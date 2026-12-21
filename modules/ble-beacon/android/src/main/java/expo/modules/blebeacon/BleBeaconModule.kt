package expo.modules.blebeacon

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.Context
import android.os.ParcelUuid
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID

// Broadcasts one 128-bit service UUID that identifies this player, in the same
// format the iOS side uses, so both platforms can see each other.
@SuppressLint("MissingPermission") // BLUETOOTH_ADVERTISE is requested from JS before start.
class BleBeaconModule : Module() {
  private var callback: AdvertiseCallback? = null

  override fun definition() = ModuleDefinition {
    Name("BleBeacon")

    Function("isSupported") {
      val adapter = adapter()
      adapter != null && adapter.isMultipleAdvertisementSupported
    }

    AsyncFunction("startAdvertising") { serviceUuid: String, promise: Promise ->
      val uuid = try {
        UUID.fromString(serviceUuid)
      } catch (e: IllegalArgumentException) {
        promise.reject("E_UUID", "Not a valid UUID: $serviceUuid", e)
        return@AsyncFunction
      }
      val adapter = adapter()
      if (adapter == null) {
        promise.reject("E_ADVERTISE", "This device has no Bluetooth", null)
        return@AsyncFunction
      }
      if (!adapter.isEnabled) {
        promise.reject("E_ADVERTISE", "Bluetooth is off", null)
        return@AsyncFunction
      }
      val advertiser = adapter.bluetoothLeAdvertiser
      if (advertiser == null) {
        promise.reject("E_ADVERTISE", "This device cannot broadcast over Bluetooth LE", null)
        return@AsyncFunction
      }
      stop(advertiser)

      val settings = AdvertiseSettings.Builder()
        .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
        .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
        .setConnectable(false)
        .build()
      val data = AdvertiseData.Builder()
        .setIncludeDeviceName(false)
        .setIncludeTxPowerLevel(false)
        .addServiceUuid(ParcelUuid(uuid))
        .build()

      val cb = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
          promise.resolve(true)
        }

        override fun onStartFailure(errorCode: Int) {
          callback = null
          promise.reject("E_ADVERTISE", describe(errorCode), null)
        }
      }
      callback = cb
      try {
        advertiser.startAdvertising(settings, data, cb)
      } catch (e: SecurityException) {
        callback = null
        promise.reject("E_PERMISSION", "Nearby devices permission was denied", e)
      }
    }

    AsyncFunction("stopAdvertising") {
      adapter()?.bluetoothLeAdvertiser?.let { stop(it) }
      true
    }

    OnDestroy {
      adapter()?.bluetoothLeAdvertiser?.let { stop(it) }
    }
  }

  private fun adapter(): BluetoothAdapter? {
    val context = appContext.reactContext ?: return null
    val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    return manager?.adapter
  }

  private fun stop(advertiser: BluetoothLeAdvertiser) {
    val cb = callback ?: return
    callback = null
    try {
      advertiser.stopAdvertising(cb)
    } catch (_: SecurityException) {
    } catch (_: IllegalStateException) {
    }
  }

  private fun describe(code: Int): String = when (code) {
    AdvertiseCallback.ADVERTISE_FAILED_DATA_TOO_LARGE -> "Advertisement too large"
    AdvertiseCallback.ADVERTISE_FAILED_TOO_MANY_ADVERTISERS -> "Too many apps are broadcasting over Bluetooth"
    AdvertiseCallback.ADVERTISE_FAILED_ALREADY_STARTED -> "Already broadcasting"
    AdvertiseCallback.ADVERTISE_FAILED_INTERNAL_ERROR -> "Bluetooth internal error"
    AdvertiseCallback.ADVERTISE_FAILED_FEATURE_UNSUPPORTED -> "This device cannot broadcast over Bluetooth LE"
    else -> "Broadcast failed (code $code)"
  }
}
