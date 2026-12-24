package expo.modules.arview

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.os.Build
import android.util.Log
import android.view.Surface
import android.view.WindowManager
import com.google.ar.core.Anchor
import com.google.ar.core.Config
import com.google.ar.core.Coordinates2d
import com.google.ar.core.DepthPoint
import com.google.ar.core.Frame
import com.google.ar.core.Plane
import com.google.ar.core.Point
import com.google.ar.core.Pose
import com.google.ar.core.Session
import com.google.ar.core.TrackingState
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.random.Random

/**
 * The AR camera. Draws the camera picture with OpenGL, lets ARCore find the
 * floor and walls, drops pickups on the floor, pins bullet holes to whatever
 * the crosshair hit, and reports where they all are on screen ~15 times a
 * second. JS draws the icons on top.
 *
 * Positions sent to JS are in dp, with the AIM zoom already applied.
 */
class ArSceneView(context: Context, appContext: AppContext) : ExpoView(context, appContext), GLSurfaceView.Renderer {
  companion object {
    private const val TAG = "ArSceneView"
    var current: WeakReference<ArSceneView>? = null
    private const val MAX_PICKUPS = 6
    private const val MAX_HOLES = 12
    private const val SPAWN_EVERY_MS = 1500L
    private const val EMIT_EVERY_MS = 66L
  }

  override val shouldUseAndroidLayout = true

  private val onFrameInfo by EventDispatcher()
  private val onArError by EventDispatcher()

  @Volatile var zoom = 1f
  @Volatile var pickupsEnabled = true

  private val density = resources.displayMetrics.density
  private val glView = GLSurfaceView(context)
  private var session: Session? = null
  private var resumed = false
  private var failed = false

  // GL thread state
  private var textureId = -1
  private var textureGiven = false
  private var program = 0
  private var viewW = 0
  private var viewH = 0
  private var geometryDirty = true
  private val quadNdc = floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)
  private val quadTex = FloatArray(8)
  private val vertexBuf: FloatBuffer = floatBuffer(8).apply { put(quadNdc); position(0) }
  private val texBuf: FloatBuffer = floatBuffer(8)
  private val proj = FloatArray(16)
  private val viewM = FloatArray(16)
  private val viewProj = FloatArray(16)
  private var lastSpawn = 0L
  private var lastEmit = 0L

  private class Item(val id: Int, val anchor: Anchor, val kind: String, val born: Long)
  private val items = mutableListOf<Item>()
  private var nextId = 1

  // Requests from JS, handled on the next frame (frames only live on the GL thread).
  private data class Req(val kind: String, val x: Float, val y: Float, val promise: Promise)
  private val requests = mutableListOf<Req>()
  private val removals = mutableListOf<Int>()

  private val poseDetector by lazy {
    PoseDetection.getClient(PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.STREAM_MODE).build())
  }
  @Volatile private var detecting = false

  init {
    current = WeakReference(this)
    glView.preserveEGLContextOnPause = true
    glView.setEGLContextClientVersion(2)
    glView.setEGLConfigChooser(8, 8, 8, 8, 16, 0)
    glView.setRenderer(this)
    glView.renderMode = GLSurfaceView.RENDERMODE_CONTINUOUSLY
    addView(glView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  // ---- lifecycle ----

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    resumeAr()
  }

  override fun onDetachedFromWindow() {
    pauseAr()
    super.onDetachedFromWindow()
  }

  fun resumeAr() {
    if (resumed || failed) return
    try {
      if (session == null) {
        val s = Session(context)
        val config = Config(s)
        config.planeFindingMode = Config.PlaneFindingMode.HORIZONTAL_AND_VERTICAL
        config.focusMode = Config.FocusMode.AUTO
        config.updateMode = Config.UpdateMode.LATEST_CAMERA_IMAGE
        config.lightEstimationMode = Config.LightEstimationMode.DISABLED
        if (s.isDepthModeSupported(Config.DepthMode.AUTOMATIC)) config.depthMode = Config.DepthMode.AUTOMATIC
        s.configure(config)
        session = s
        textureGiven = false
      }
      session?.resume()
      glView.onResume()
      resumed = true
      geometryDirty = true
    } catch (e: Exception) {
      Log.e(TAG, "AR start failed", e)
      fail("AR could not start: ${e.javaClass.simpleName}")
    }
  }

  fun pauseAr() {
    if (!resumed) return
    resumed = false
    glView.onPause()
    try {
      session?.pause()
    } catch (e: Exception) {
      Log.w(TAG, "pause", e)
    }
  }

  fun destroy() {
    pauseAr()
    session?.close()
    session = null
    synchronized(requests) {
      requests.forEach { it.promise.resolve(null) }
      requests.clear()
    }
    if (current?.get() === this) current = null
  }

  private fun fail(message: String) {
    failed = true
    post { onArError(mapOf("message" to message)) }
  }

  // ---- calls from JS (main thread) ----

  fun requestDetect(x: Float, y: Float, promise: Promise) {
    synchronized(requests) { requests.add(Req("detect", x, y, promise)) }
  }

  fun requestHole(x: Float, y: Float, promise: Promise) {
    synchronized(requests) { requests.add(Req("hole", x, y, promise)) }
  }

  fun removeAnchor(id: Int) {
    synchronized(removals) { removals.add(id) }
  }

  // ---- GL ----

  override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
    GLES20.glClearColor(0f, 0f, 0f, 1f)
    val tex = IntArray(1)
    GLES20.glGenTextures(1, tex, 0)
    textureId = tex[0]
    GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, textureId)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    program = makeProgram(
      """
      attribute vec2 a_Position;
      attribute vec2 a_TexCoord;
      uniform float u_Zoom;
      varying vec2 v_TexCoord;
      void main() {
        gl_Position = vec4(a_Position * u_Zoom, 0.0, 1.0);
        v_TexCoord = a_TexCoord;
      }
      """.trimIndent(),
      """
      #extension GL_OES_EGL_image_external : require
      precision mediump float;
      varying vec2 v_TexCoord;
      uniform samplerExternalOES u_Texture;
      void main() {
        gl_FragColor = texture2D(u_Texture, v_TexCoord);
      }
      """.trimIndent()
    )
    textureGiven = false
  }

  override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
    GLES20.glViewport(0, 0, width, height)
    viewW = width
    viewH = height
    geometryDirty = true
  }

  override fun onDrawFrame(gl: GL10?) {
    GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
    val s = session ?: return
    if (!resumed) return
    try {
      if (!textureGiven && textureId >= 0) {
        s.setCameraTextureName(textureId)
        textureGiven = true
      }
      if (geometryDirty && viewW > 0) {
        s.setDisplayGeometry(displayRotation(), viewW, viewH)
        geometryDirty = false
      }
      val frame = s.update()
      if (frame.hasDisplayGeometryChanged() || quadTex.all { it == 0f }) {
        frame.transformCoordinates2d(Coordinates2d.OPENGL_NORMALIZED_DEVICE_COORDINATES, quadNdc, Coordinates2d.TEXTURE_NORMALIZED, quadTex)
        texBuf.position(0)
        texBuf.put(quadTex)
        texBuf.position(0)
      }
      drawBackground()
      if (frame.timestamp == 0L) return

      val camera = frame.camera
      val tracking = camera.trackingState == TrackingState.TRACKING
      handleRemovals()
      handleRequests(frame, tracking)
      val now = System.currentTimeMillis()
      if (tracking) {
        camera.getProjectionMatrix(proj, 0, 0.05f, 100f)
        camera.getViewMatrix(viewM, 0)
        Matrix.multiplyMM(viewProj, 0, proj, 0, viewM, 0)
        if (pickupsEnabled && now - lastSpawn > SPAWN_EVERY_MS) {
          lastSpawn = now
          spawnPickup(s, camera.pose)
        }
      }
      if (now - lastEmit > EMIT_EVERY_MS) {
        lastEmit = now
        emit(s, tracking, camera.pose, camera.trackingFailureReason.name)
      }
    } catch (e: Throwable) {
      Log.e(TAG, "frame", e)
      if (e is com.google.ar.core.exceptions.CameraNotAvailableException) fail("Camera is in use by another app")
    }
  }

  private fun drawBackground() {
    GLES20.glDisable(GLES20.GL_DEPTH_TEST)
    GLES20.glDepthMask(false)
    GLES20.glUseProgram(program)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, textureId)
    GLES20.glUniform1i(GLES20.glGetUniformLocation(program, "u_Texture"), 0)
    GLES20.glUniform1f(GLES20.glGetUniformLocation(program, "u_Zoom"), zoom)
    val pos = GLES20.glGetAttribLocation(program, "a_Position")
    val tex = GLES20.glGetAttribLocation(program, "a_TexCoord")
    vertexBuf.position(0)
    GLES20.glVertexAttribPointer(pos, 2, GLES20.GL_FLOAT, false, 0, vertexBuf)
    GLES20.glVertexAttribPointer(tex, 2, GLES20.GL_FLOAT, false, 0, texBuf)
    GLES20.glEnableVertexAttribArray(pos)
    GLES20.glEnableVertexAttribArray(tex)
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    GLES20.glDisableVertexAttribArray(pos)
    GLES20.glDisableVertexAttribArray(tex)
    GLES20.glDepthMask(true)
  }

  // ---- pickups and holes ----

  private fun spawnPickup(s: Session, cam: Pose) {
    // Forget pickups far behind us or no longer tracked.
    items.removeAll { item ->
      val gone = item.kind == "pickup" && (item.anchor.trackingState == TrackingState.STOPPED ||
        hypot(item.anchor.pose.tx() - cam.tx(), item.anchor.pose.tz() - cam.tz()) > 15f)
      if (gone) item.anchor.detach()
      gone
    }
    if (items.count { it.kind == "pickup" } >= MAX_PICKUPS) return
    val floors = s.getAllTrackables(Plane::class.java).filter {
      it.trackingState == TrackingState.TRACKING && it.subsumedBy == null &&
        it.type == Plane.Type.HORIZONTAL_UPWARD_FACING && it.centerPose.ty() < cam.ty() - 0.5f
    }
    if (floors.isEmpty()) return
    val plane = floors[Random.nextInt(floors.size)]
    repeat(8) {
      val dx = (Random.nextFloat() - 0.5f) * plane.extentX
      val dz = (Random.nextFloat() - 0.5f) * plane.extentZ
      val pose = plane.centerPose.compose(Pose.makeTranslation(dx, 0f, dz))
      val dist = hypot(pose.tx() - cam.tx(), pose.tz() - cam.tz())
      if (dist < 1.0f || dist > 5f || !plane.isPoseInPolygon(pose)) return@repeat
      if (items.any { it.kind == "pickup" && hypot(it.anchor.pose.tx() - pose.tx(), it.anchor.pose.tz() - pose.tz()) < 0.8f }) return@repeat
      items.add(Item(nextId++, plane.createAnchor(pose), "pickup", System.currentTimeMillis()))
      return
    }
  }

  private fun handleRemovals() {
    val ids = synchronized(removals) { removals.toList().also { removals.clear() } }
    if (ids.isEmpty()) return
    items.removeAll { item -> (item.id in ids).also { if (it) item.anchor.detach() } }
  }

  private fun handleRequests(frame: Frame, tracking: Boolean) {
    val reqs = synchronized(requests) { requests.toList().also { requests.clear() } }
    for (r in reqs) {
      val (x, y) = unzoomed(r.x * density, r.y * density)
      when (r.kind) {
        "hole" -> r.promise.resolve(if (tracking) placeHole(frame, x, y) else -1)
        "detect" -> detect(frame, x, y, r.promise)
      }
    }
  }

  private fun placeHole(frame: Frame, x: Float, y: Float): Int {
    val hit = frame.hitTest(x, y).firstOrNull { h ->
      when (val t = h.trackable) {
        is Plane -> t.isPoseInPolygon(h.hitPose) && h.distance < 15f
        is DepthPoint -> h.distance < 15f
        is Point -> t.orientationMode == Point.OrientationMode.ESTIMATED_SURFACE_NORMAL && h.distance < 15f
        else -> false
      }
    } ?: return -1
    val holes = items.filter { it.kind == "hole" }
    if (holes.size >= MAX_HOLES) {
      val oldest = holes.minByOrNull { it.born }!!
      oldest.anchor.detach()
      items.remove(oldest)
    }
    val item = Item(nextId++, hit.createAnchor(), "hole", System.currentTimeMillis())
    items.add(item)
    return item.id
  }

  /** Is there a person under (x, y) view pixels? null = could not check. */
  private fun detect(frame: Frame, x: Float, y: Float, promise: Promise) {
    if (detecting) {
      promise.resolve(null)
      return
    }
    val image = try {
      frame.acquireCameraImage()
    } catch (e: Exception) {
      promise.resolve(null)
      return
    }
    val out = FloatArray(2)
    frame.transformCoordinates2d(Coordinates2d.VIEW, floatArrayOf(x, y), Coordinates2d.IMAGE_PIXELS, out)
    val w = image.width.toFloat()
    val h = image.height.toFloat()
    val rotation = imageRotation()
    // Landmarks come back in the upright image; move the crosshair there too.
    val (px, py, uw, uh) = when (rotation) {
      90 -> listOf(h - out[1], out[0], h, w)
      180 -> listOf(w - out[0], h - out[1], w, h)
      270 -> listOf(out[1], w - out[0], h, w)
      else -> listOf(out[0], out[1], w, h)
    }
    detecting = true
    val input = try {
      InputImage.fromMediaImage(image, rotation)
    } catch (e: Exception) {
      image.close()
      detecting = false
      promise.resolve(null)
      return
    }
    poseDetector.process(input)
      .addOnSuccessListener { pose ->
        val pts = pose.allPoseLandmarks.filter { it.inFrameLikelihood > 0.5f }
        if (pts.size < 6) {
          promise.resolve(false)
        } else {
          val minX = pts.minOf { it.position.x }
          val maxX = pts.maxOf { it.position.x }
          val minY = pts.minOf { it.position.y }
          val maxY = pts.maxOf { it.position.y }
          val padX = (maxX - minX) * 0.15f + uw * 0.04f
          val padY = (maxY - minY) * 0.08f + uh * 0.04f
          promise.resolve(px >= minX - padX && px <= maxX + padX && py >= minY - padY && py <= maxY + padY)
        }
      }
      .addOnFailureListener { promise.resolve(null) }
      .addOnCompleteListener {
        image.close()
        detecting = false
      }
  }

  private fun emit(s: Session, tracking: Boolean, cam: Pose, reason: String) {
    val ground = s.getAllTrackables(Plane::class.java).any {
      it.trackingState == TrackingState.TRACKING && it.type == Plane.Type.HORIZONTAL_UPWARD_FACING
    }
    val pickups = ArrayList<Map<String, Any>>()
    val holes = ArrayList<Map<String, Any>>()
    if (tracking) {
      for (item in items) {
        if (item.anchor.trackingState != TrackingState.TRACKING) continue
        val p = item.anchor.pose
        val clip = FloatArray(4)
        Matrix.multiplyMV(clip, 0, viewProj, 0, floatArrayOf(p.tx(), p.ty(), p.tz(), 1f), 0)
        if (clip[3] <= 0.01f) continue
        val nx = clip[0] / clip[3] * zoom
        val ny = clip[1] / clip[3] * zoom
        if (abs(nx) > 1.3f || abs(ny) > 1.3f) continue
        val sx = (nx + 1f) / 2f * viewW / density
        val sy = (1f - ny) / 2f * viewH / density
        val d = hypot(hypot(p.tx() - cam.tx(), p.ty() - cam.ty()), p.tz() - cam.tz())
        val m = mapOf<String, Any>("id" to item.id, "x" to sx.toDouble(), "y" to sy.toDouble(), "d" to d.toDouble())
        if (item.kind == "pickup") pickups.add(m) else holes.add(m)
      }
    }
    val info = mapOf<String, Any>(
      "tracking" to tracking,
      "ground" to ground,
      "reason" to reason,
      "pickups" to pickups,
      "holes" to holes,
    )
    post { onFrameInfo(info) }
  }

  // ---- helpers ----

  /** A point on the zoomed screen, as a point on the unzoomed camera picture. */
  private fun unzoomed(x: Float, y: Float): Pair<Float, Float> {
    val cx = viewW / 2f
    val cy = viewH / 2f
    return Pair(cx + (x - cx) / zoom, cy + (y - cy) / zoom)
  }

  private fun displayRotation(): Int {
    @Suppress("DEPRECATION")
    val d = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) context.display
    else (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay
    return d?.rotation ?: Surface.ROTATION_90
  }

  /** Degrees the camera image must turn clockwise to be upright on this screen. */
  private fun imageRotation(): Int {
    val sensor = try {
      val id = session?.cameraConfig?.cameraId
      val mgr = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
      if (id != null) mgr.getCameraCharacteristics(id).get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90 else 90
    } catch (e: Exception) {
      90
    }
    val display = displayRotation() * 90
    return ((sensor - display) % 360 + 360) % 360
  }

  private fun floatBuffer(n: Int): FloatBuffer =
    ByteBuffer.allocateDirect(n * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()

  private fun makeProgram(vs: String, fs: String): Int {
    fun compile(type: Int, src: String): Int {
      val sh = GLES20.glCreateShader(type)
      GLES20.glShaderSource(sh, src)
      GLES20.glCompileShader(sh)
      val ok = IntArray(1)
      GLES20.glGetShaderiv(sh, GLES20.GL_COMPILE_STATUS, ok, 0)
      if (ok[0] == 0) Log.e(TAG, "shader: " + GLES20.glGetShaderInfoLog(sh))
      return sh
    }
    val p = GLES20.glCreateProgram()
    GLES20.glAttachShader(p, compile(GLES20.GL_VERTEX_SHADER, vs))
    GLES20.glAttachShader(p, compile(GLES20.GL_FRAGMENT_SHADER, fs))
    GLES20.glLinkProgram(p)
    return p
  }
}
