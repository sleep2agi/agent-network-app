import ExpoModulesCore

// Expo 56 AudioStream.start sets .record even if setAudioModeAsync requested
// .playAndRecord. Keep dictation on that stream and own only foreground calls.
public final class AnetCallAudioModule: Module {
  private let capture = CallCapture()

  public func definition() -> ModuleDefinition {
    Name("AnetCallAudio")
    Events("onCallSamples", "onCallEnded")

    AsyncFunction("start") { (id: String) -> [String: String] in
      try self.capture.start(id) { [weak self] event, body in
        self?.sendEvent(event, body)
      }
    }.runOnQueue(.main)

    AsyncFunction("stop") { (id: String) in
      self.capture.stop(id)
    }.runOnQueue(.main)

    OnAppEntersBackground { self.capture.close() }
    OnDestroy { self.capture.close() }
  }
}
