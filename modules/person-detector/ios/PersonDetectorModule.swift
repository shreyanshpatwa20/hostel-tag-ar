import ExpoModulesCore
import ImageIO
import UIKit
import Vision

// Finds people in a still photo using Apple's built-in human detector.
// Runs on the device; nothing is uploaded. The photo is deleted afterwards.
public final class PersonDetectorModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PersonDetector")

    AsyncFunction("detectPeople") { (uri: String, promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        let url = URL(string: uri) ?? URL(fileURLWithPath: uri)
        defer { try? FileManager.default.removeItem(at: url) }

        guard let image = UIImage(contentsOfFile: url.path), let cgImage = image.cgImage else {
          promise.reject("E_IMAGE", "Could not read the photo")
          return
        }

        let request = VNDetectHumanRectanglesRequest()
        if #available(iOS 15.0, *) {
          request.upperBodyOnly = false
        }
        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: Self.orientation(image.imageOrientation))
        do {
          try handler.perform([request])
        } catch {
          promise.reject("E_DETECT", error.localizedDescription)
          return
        }

        // Vision's boxes have their origin at the bottom-left; flip to top-left.
        let people: [[String: Double]] = (request.results ?? []).map { obs in
          let b = obs.boundingBox
          return ["x": Double(b.minX), "y": Double(1 - b.maxY), "w": Double(b.width), "h": Double(b.height)]
        }
        promise.resolve(["people": people])
      }
    }
  }

  private static func orientation(_ o: UIImage.Orientation) -> CGImagePropertyOrientation {
    switch o {
    case .up: return .up
    case .down: return .down
    case .left: return .left
    case .right: return .right
    case .upMirrored: return .upMirrored
    case .downMirrored: return .downMirrored
    case .leftMirrored: return .leftMirrored
    case .rightMirrored: return .rightMirrored
    @unknown default: return .up
    }
  }
}
