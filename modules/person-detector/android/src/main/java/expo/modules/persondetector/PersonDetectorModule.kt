package expo.modules.persondetector

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.PoseDetector
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

// Finds a person in a still photo with Google ML Kit pose detection.
// The model ships inside the app and runs on the device; nothing is uploaded.
// ML Kit's pose detector finds the most prominent person, which is the one
// in front of the camera, so this returns at most one box.
class PersonDetectorModule : Module() {
  private val detector: PoseDetector by lazy {
    PoseDetection.getClient(
      PoseDetectorOptions.Builder()
        .setDetectorMode(PoseDetectorOptions.SINGLE_IMAGE_MODE)
        .build()
    )
  }

  override fun definition() = ModuleDefinition {
    Name("PersonDetector")

    AsyncFunction("detectPeople") { uri: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("E_CONTEXT", "App is not ready", null)
        return@AsyncFunction
      }
      val parsed = Uri.parse(uri)
      val image = try {
        InputImage.fromFilePath(context, parsed)
      } catch (e: Exception) {
        deleteQuietly(parsed)
        promise.reject("E_IMAGE", "Could not read the photo", e)
        return@AsyncFunction
      }

      // Landmarks come back in the upright image; swap sides for rotated photos.
      val rotated = image.rotationDegrees % 180 != 0
      val w = (if (rotated) image.height else image.width).toFloat()
      val h = (if (rotated) image.width else image.height).toFloat()

      detector.process(image)
        .addOnSuccessListener { pose ->
          deleteQuietly(parsed)
          val points = pose.allPoseLandmarks.filter { it.inFrameLikelihood > 0.5f }
          val people = if (points.size < 6 || w <= 0f || h <= 0f) {
            emptyList()
          } else {
            val minX = points.minOf { it.position.x } / w
            val maxX = points.maxOf { it.position.x } / w
            val minY = points.minOf { it.position.y } / h
            val maxY = points.maxOf { it.position.y } / h
            // Landmarks sit inside the body outline; pad the box a little.
            val padX = (maxX - minX) * 0.15f
            val padY = (maxY - minY) * 0.08f
            val x = (minX - padX).coerceIn(0f, 1f)
            val y = (minY - padY).coerceIn(0f, 1f)
            listOf(
              mapOf(
                "x" to x.toDouble(),
                "y" to y.toDouble(),
                "w" to ((maxX + padX).coerceIn(0f, 1f) - x).toDouble(),
                "h" to ((maxY + padY).coerceIn(0f, 1f) - y).toDouble()
              )
            )
          }
          promise.resolve(mapOf("people" to people))
        }
        .addOnFailureListener { e ->
          deleteQuietly(parsed)
          promise.reject("E_DETECT", e.message ?: "Detection failed", e)
        }
    }

    OnDestroy {
      detector.close()
    }
  }

  private fun deleteQuietly(uri: Uri) {
    try {
      uri.path?.let { File(it).delete() }
    } catch (_: Exception) {
    }
  }
}
