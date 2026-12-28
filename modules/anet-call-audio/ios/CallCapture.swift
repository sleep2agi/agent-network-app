import AVFoundation
#if canImport(UIKit)
import UIKit
#endif

private enum CaptureError: Error { case unavailable, invalidFormat }

final class CallCapture {
  private static let externalOutputPorts: Set<AVAudioSession.Port> = [
    .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .airPlay, .carAudio, .usbAudio
  ]
  var onInterrupted: ((String, Bool) -> Void)?
  private var active: String?
  private var isRealtime = false
  private var engine: AVAudioEngine?
  private var speaker: AVAudioPlayerNode?
  private var generation = 0
  private var interrupted = false
  private var observers: [NSObjectProtocol] = []

  private func hasExternalOutputRoute(_ session: AVAudioSession) -> Bool {
    session.currentRoute.outputs.contains {
      Self.externalOutputPorts.contains($0.portType)
    }
  }

  private func preferSpeakerIfNoExternalRoute(_ session: AVAudioSession) {
    let outputs = session.currentRoute.outputs
    let hasExternal = hasExternalOutputRoute(session)
    let alreadySpeaker = outputs.contains { $0.portType == .builtInSpeaker }
    if !hasExternal && !alreadySpeaker {
      try? session.overrideOutputAudioPort(.speaker)
    } else if hasExternal && alreadySpeaker {
      try? session.overrideOutputAudioPort(.none)
    }
  }

  private func installInputTap(
    id: String,
    graph: AVAudioEngine,
    session: AVAudioSession,
    emit: @escaping (String, [String: Any?]) -> Void
  ) throws {
    let mic = graph.inputNode
    // Voice processing is optional. Report the effective state, not the request.
    try? mic.setVoiceProcessingEnabled(true)
    mic.removeTap(onBus: 0)
    let format = mic.outputFormat(forBus: 0)
    guard format.sampleRate >= 8000, format.channelCount > 0,
          format.commonFormat == .pcmFormatFloat32,
          !format.isInterleaved || format.channelCount == 1 else { throw CaptureError.invalidFormat }
    let rate = format.sampleRate
    mic.installTap(onBus: 0, bufferSize: AVAudioFrameCount(rate * 0.04), format: format) {
      [weak self] buffer, _ in
      guard buffer.frameLength > 0, let samples = buffer.floatChannelData?[0] else { return }
      // Copy one channel before the engine recycles its buffer. Encoding and
      // event delivery happen off the audio thread, never to disk.
      let bytes = Data(bytes: samples, count: Int(buffer.frameLength) * MemoryLayout<Float>.size)
      DispatchQueue.main.async { [weak self] in
        guard let self, self.active == id, !self.interrupted, let engine = self.engine else { return }
        // A player or a route change can reconfigure the shared session.
        // Sample this off the render thread and fail closed on bypass.
        let input = engine.inputNode
        let processed = engine.isRunning && session.category == .playAndRecord &&
          session.mode == .voiceChat && input.isVoiceProcessingEnabled &&
          !input.isVoiceProcessingBypassed
        emit("onCallSamples", ["id": id, "pcm": bytes.base64EncodedString(),
                               "rate": rate, "echoCancellation": processed])
      }
    }
  }

  private func handleInterruption(
    id: String,
    session: AVAudioSession,
    note: Notification,
    emit: @escaping (String, [String: Any?]) -> Void,
    end: @escaping () -> Void
  ) {
    guard active == id,
          let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt else { return }
    if type == AVAudioSession.InterruptionType.began.rawValue {
      interrupted = true
      speaker?.pause()
      onInterrupted?(id, true)
    } else if type == AVAudioSession.InterruptionType.ended.rawValue {
      resumeAfterInterruption(id: id, session: session, attempt: 0, emit: emit, end: end)
    }
  }

  private func resumeAfterInterruption(
    id: String,
    session: AVAudioSession,
    attempt: Int,
    emit: @escaping (String, [String: Any?]) -> Void,
    end: @escaping () -> Void
  ) {
    guard active == id else { return }
    do {
      try session.setActive(true)
      preferSpeakerIfNoExternalRoute(session)
      if let graph = engine, !graph.isRunning {
        do {
          try graph.start()
        } catch {
          try installInputTap(id: id, graph: graph, session: session, emit: emit)
          try graph.start()
        }
      }
      // Drop pre-interruption stale audio buffers and safely resume the player node.
      generation += 1
      speaker?.stop()
      if let player = speaker, engine?.isRunning == true {
        player.play()
      }
      interrupted = false
      onInterrupted?(id, false)
    } catch {
      if attempt < 2 {
        let delay: TimeInterval = attempt == 0 ? 0.3 : 0.6
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
          self?.resumeAfterInterruption(id: id, session: session, attempt: attempt + 1, emit: emit, end: end)
        }
      } else {
        end()
      }
    }
  }

  private func handleRouteChange(
    id: String,
    session: AVAudioSession,
    note: Notification,
    emit: @escaping (String, [String: Any?]) -> Void
  ) {
    guard active == id,
          let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
    if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue ||
       reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue {
      if reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue,
         hasExternalOutputRoute(session) {
        try? session.overrideOutputAudioPort(.none)
      }
      self.preferSpeakerIfNoExternalRoute(session)
      if !interrupted, let graph = engine, !graph.isRunning {
        do {
          try graph.start()
        } catch {
          try? installInputTap(id: id, graph: graph, session: session, emit: emit)
          try? graph.start()
        }
        if let player = speaker, graph.isRunning, !player.isPlaying {
          player.play()
        }
      }
    } else if reason == AVAudioSession.RouteChangeReason.categoryChange.rawValue ||
              reason == AVAudioSession.RouteChangeReason.override.rawValue {
      self.preferSpeakerIfNoExternalRoute(session)
    }
  }

  func start(_ id: String, realtime: Bool = false, emit: @escaping (String, [String: Any?]) -> Void) throws -> [String: String] {
    let session = AVAudioSession.sharedInstance()
    guard !id.isEmpty, active == nil, session.recordPermission == .granted,
          session.isInputAvailable else { throw CaptureError.unavailable }
    active = id
    isRealtime = realtime
    interrupted = false
    do {
      // Keep .playAndRecord + .voiceChat + speaker/Bluetooth active across lock screen and mute
      // (JS mute drops mic frames without stopping AVAudioEngine so iOS won't suspend after 30s).
      var options: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetoothA2DP]
      #if compiler(>=6.2)
      options.insert(.allowBluetoothHFP)
      #else
      options.insert(.allowBluetooth)
      #endif
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
      try session.setActive(true)
      preferSpeakerIfNoExternalRoute(session)
      let graph = AVAudioEngine()
      try installInputTap(id: id, graph: graph, session: session, emit: emit)
      engine = graph
      if realtime {
        guard let output = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1) else {
          throw CaptureError.invalidFormat
        }
        let node = AVAudioPlayerNode()
        graph.attach(node)
        graph.connect(node, to: graph.mainMixerNode, format: output)
        speaker = node
      }
      try graph.start()
      preferSpeakerIfNoExternalRoute(session)

      let center = NotificationCenter.default
      let end: () -> Void = { [weak self] in
        guard let self, self.active == id else { return }
        self.stop(id)
        emit("onCallEnded", ["id": id])
      }
      observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification,
        object: session, queue: .main) { [weak self] note in
          self?.handleInterruption(id: id, session: session, note: note, emit: emit, end: end)
        })
      observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification,
        object: session, queue: .main) { [weak self] note in
          self?.handleRouteChange(id: id, session: session, note: note, emit: emit)
        })
      observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange,
        object: graph, queue: .main) { [weak self] _ in
          guard let self, self.active == id, !self.interrupted, let currentGraph = self.engine else { return }
          self.preferSpeakerIfNoExternalRoute(session)
          try? self.installInputTap(id: id, graph: currentGraph, session: session, emit: emit)
          if !currentGraph.isRunning {
            try? currentGraph.start()
          }
          if let player = self.speaker, currentGraph.isRunning, !player.isPlaying {
            player.play()
          }
        })
      observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification,
        object: session, queue: .main) { [weak self] _ in
          self?.handleMediaServicesReset(id: id, session: session, emit: emit, end: end)
        })
      #if canImport(UIKit)
      for name in [UIApplication.willEnterForegroundNotification, UIApplication.didBecomeActiveNotification] {
        observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
          self?.ensureEngineRunning(id: id, session: session, emit: emit, end: end)
        })
      }
      #endif
      return ["input": session.currentRoute.inputs.first?.portName ?? "",
              "output": session.currentRoute.outputs.first?.portName ?? ""]
    } catch {
      stop(id)
      throw error
    }
  }

  private func ensureEngineRunning(
    id: String,
    session: AVAudioSession,
    emit: @escaping (String, [String: Any?]) -> Void,
    end: @escaping () -> Void
  ) {
    guard active == id else { return }
    if interrupted || engine?.isRunning != true {
      resumeAfterInterruption(id: id, session: session, attempt: 0, emit: emit, end: end)
    }
  }

  private func handleMediaServicesReset(
    id: String,
    session: AVAudioSession,
    emit: @escaping (String, [String: Any?]) -> Void,
    end: @escaping () -> Void
  ) {
    guard active == id else { return }
    interrupted = true
    onInterrupted?(id, true)
    generation += 1
    speaker?.stop()
    speaker = nil
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
    do {
      var options: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetoothA2DP]
      #if compiler(>=6.2)
      options.insert(.allowBluetoothHFP)
      #else
      options.insert(.allowBluetooth)
      #endif
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
      let graph = AVAudioEngine()
      try installInputTap(id: id, graph: graph, session: session, emit: emit)
      if isRealtime {
        guard let output = AVAudioFormat(standardFormatWithSampleRate: 24000, channels: 1) else {
          throw CaptureError.invalidFormat
        }
        let node = AVAudioPlayerNode()
        graph.attach(node)
        graph.connect(node, to: graph.mainMixerNode, format: output)
        speaker = node
      }
      engine = graph
      observers.append(NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange,
        object: graph, queue: .main) { [weak self] _ in
          guard let self, self.active == id, !self.interrupted, let currentGraph = self.engine else { return }
          self.preferSpeakerIfNoExternalRoute(session)
          try? self.installInputTap(id: id, graph: currentGraph, session: session, emit: emit)
          if !currentGraph.isRunning {
            try? currentGraph.start()
          }
          if let player = self.speaker, currentGraph.isRunning, !player.isPlaying {
            player.play()
          }
        })
      resumeAfterInterruption(id: id, session: session, attempt: 0, emit: emit, end: end)
    } catch {
      end()
    }
  }

  // Use the same play-and-record engine as the mic. The player's mixer
  // resamples to the current route. Report device playback, not scheduling.
  func play(_ id: String, pcm: String, played: @escaping () -> Void) throws {
    guard active == id else { throw CaptureError.unavailable }
    if interrupted {
      DispatchQueue.main.async { played() }
      return
    }
    if let graph = engine, !graph.isRunning {
      try? graph.start()
    }
    guard let player = speaker, engine?.isRunning == true,
          let bytes = Data(base64Encoded: pcm), !bytes.isEmpty, bytes.count <= 196608, bytes.count % 2 == 0,
          let audio = AVAudioPCMBuffer(pcmFormat: player.outputFormat(forBus: 0),
                                       frameCapacity: AVAudioFrameCount(bytes.count / 2)),
          let samples = audio.floatChannelData?[0] else { throw CaptureError.invalidFormat }
    audio.frameLength = audio.frameCapacity
    bytes.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
      for i in 0..<Int(audio.frameLength) {
        let word = UInt16(raw[2 * i]) | UInt16(raw[2 * i + 1]) << 8
        samples[i] = Float(Int16(bitPattern: word)) / 32768
      }
    }
    let epoch = generation
    player.scheduleBuffer(audio, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      DispatchQueue.main.async { [weak self] in
        guard self?.active == id, self?.generation == epoch else { return }
        played()
      }
    }
    if !player.isPlaying { player.play() }
  }

  func clear(_ id: String) {
    guard active == id else { return }
    generation += 1
    speaker?.stop()
  }

  func stop(_ id: String) {
    guard active == id else { return }
    clear(id)
    interrupted = false
    speaker = nil
    active = nil
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers.removeAll()
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  func close() {
    if Thread.isMainThread {
      if let id = active { stop(id) }
    } else {
      DispatchQueue.main.async { [self] in if let id = active { stop(id) } }
    }
  }
}
