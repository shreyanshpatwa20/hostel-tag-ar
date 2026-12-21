import CoreBluetooth
import ExpoModulesCore

// Broadcasts one 128-bit service UUID that identifies this player.
// iOS only lets apps put service UUIDs and a local name in an advertisement,
// so the player id is encoded inside the UUID itself (see src/proximity.ts).
//
// Limitation: while the app is in the background or the phone is locked,
// iOS moves service UUIDs into an "overflow area" that Android phones cannot
// read. Players must keep the game open on screen during a window.
public final class BleBeaconModule: Module {
  private var beacon: Beacon?

  public func definition() -> ModuleDefinition {
    Name("BleBeacon")

    Function("isSupported") { () -> Bool in
      true
    }

    AsyncFunction("startAdvertising") { (serviceUuid: String, promise: Promise) in
      guard let uuid = UUID(uuidString: serviceUuid) else {
        promise.reject("E_UUID", "Not a valid UUID: \(serviceUuid)")
        return
      }
      DispatchQueue.main.async {
        if self.beacon == nil {
          self.beacon = Beacon()
        }
        self.beacon?.start(uuid: CBUUID(nsuuid: uuid)) { error in
          if let error = error {
            promise.reject("E_ADVERTISE", error)
          } else {
            promise.resolve(true)
          }
        }
      }
    }

    AsyncFunction("stopAdvertising") { (promise: Promise) in
      DispatchQueue.main.async {
        self.beacon?.stop()
        promise.resolve(true)
      }
    }

    OnDestroy {
      DispatchQueue.main.async {
        self.beacon?.stop()
      }
    }
  }
}

final class Beacon: NSObject, CBPeripheralManagerDelegate {
  private var manager: CBPeripheralManager!
  private var currentUuid: CBUUID?
  private var pending: ((String?) -> Void)?

  override init() {
    super.init()
    manager = CBPeripheralManager(delegate: self, queue: .main)
  }

  func start(uuid: CBUUID, completion: @escaping (String?) -> Void) {
    finish("Replaced by a newer start request")
    currentUuid = uuid
    pending = completion
    switch manager.state {
    case .poweredOn:
      advertise()
    case .unknown, .resetting:
      break // wait for peripheralManagerDidUpdateState
    default:
      finish(Beacon.describe(manager.state))
    }
  }

  func stop() {
    currentUuid = nil
    finish("Stopped")
    if manager.isAdvertising {
      manager.stopAdvertising()
    }
  }

  private func advertise() {
    guard let uuid = currentUuid else { return }
    if manager.isAdvertising {
      manager.stopAdvertising()
    }
    manager.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [uuid]])
  }

  private func finish(_ error: String?) {
    let callback = pending
    pending = nil
    callback?(error)
  }

  func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
    switch peripheral.state {
    case .poweredOn:
      // Also restarts advertising after Bluetooth is switched off and on again.
      advertise()
    case .unknown, .resetting:
      break
    default:
      finish(Beacon.describe(peripheral.state))
    }
  }

  func peripheralManagerDidStartAdvertising(_ peripheral: CBPeripheralManager, error: Error?) {
    finish(error?.localizedDescription)
  }

  private static func describe(_ state: CBManagerState) -> String {
    switch state {
    case .poweredOff: return "Bluetooth is off"
    case .unauthorized: return "Bluetooth permission was denied"
    case .unsupported: return "This device cannot broadcast over Bluetooth LE"
    default: return "Bluetooth is not ready"
    }
  }
}
