package expo.modules.arview

import com.google.ar.core.ArCoreApk
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Google ARCore camera for the game: live camera, floor finding, pickups
// pinned to the floor, bullet holes pinned to real surfaces, and person
// detection on the AR camera frames.
class ArViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ArView")

    AsyncFunction("checkAvailability") {
      val ctx = appContext.reactContext ?: return@AsyncFunction "unsupported"
      val a = try {
        ArCoreApk.getInstance().checkAvailability(ctx)
      } catch (e: Exception) {
        return@AsyncFunction "unsupported"
      }
      when {
        a == ArCoreApk.Availability.SUPPORTED_INSTALLED -> "supported"
        a == ArCoreApk.Availability.SUPPORTED_APK_TOO_OLD || a == ArCoreApk.Availability.SUPPORTED_NOT_INSTALLED -> "needs-install"
        a.isTransient -> "checking"
        else -> "unsupported"
      }
    }

    // Opens Google Play to install or update Google Play Services for AR.
    AsyncFunction("requestInstall") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.resolve("unsupported")
        return@AsyncFunction
      }
      try {
        val status = ArCoreApk.getInstance().requestInstall(activity, true)
        promise.resolve(if (status == ArCoreApk.InstallStatus.INSTALLED) "supported" else "installing")
      } catch (e: Exception) {
        promise.resolve("unsupported")
      }
    }.runOnQueue(Queues.MAIN)

    View(ArSceneView::class) {
      Events("onFrameInfo", "onArError")

      Prop("zoom") { view: ArSceneView, zoom: Double ->
        view.zoom = zoom.toFloat()
      }

      Prop("pickups") { view: ArSceneView, enabled: Boolean ->
        view.pickupsEnabled = enabled
      }

      AsyncFunction("detectPerson") { view: ArSceneView, x: Double, y: Double, promise: Promise ->
        view.requestDetect(x.toFloat(), y.toFloat(), promise)
      }

      AsyncFunction("placeHole") { view: ArSceneView, x: Double, y: Double, promise: Promise ->
        view.requestHole(x.toFloat(), y.toFloat(), promise)
      }

      AsyncFunction("remove") { view: ArSceneView, id: Int ->
        view.removeAnchor(id)
      }

      OnViewDestroys { view -> view.destroy() }
    }

    OnActivityEntersForeground { ArSceneView.current?.get()?.resumeAr() }
    OnActivityEntersBackground { ArSceneView.current?.get()?.pauseAr() }
  }
}
