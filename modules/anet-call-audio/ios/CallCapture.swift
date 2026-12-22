import AVFoundation

private enum CaptureError: Error { case unavailable, invalidFormat }

final class CallCapture {
  private static let externalOutputPorts: Set<AVAudioSession.Port> = [
    .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .airPlay, .carAudio, .usbAudio
  ]
  private var active: String?
  private var engine: AVAudioEngine?
  private var speaker: AVAudioPlayerNode?
  private var generation = 0
  private var observers: [NSObjectProtocol] = []

  private func preferSpeakerIfNoExternalRoute(_ session: AVAudioSession) {
    let outputs = session.currentRoute.outputs
    let hasExternal = outputs.contains {
      Self.externalOutputPorts.contains($0.portType)
    }
    let alreadySpeaker = outputs.contains { $0.portType == .builtInSpeaker }
    if !hasExternal && !alreadySpeaker {
      try? session.overrideOutputAudioPort(.speaker)
    }
  }

  func start(_ id: String, realtime: Bool = false, emit: @escaping (String, [String: Any?]) -> Void) throws -> [String: String] {
    let session = AVAudioSession.sharedInstance()
    guard !id.isEmpty, active == nil, session.recordPermission == .granted,
          session.isInputAvailable else { throw CaptureError.unavailable }
    active = id
    do {
      var options: AVAudioSession.CategoryOptions = [.defaultToSpeaker]
      #if compiler(>=6.2)
      options.insert(.allowBluetoothHFP)
      #else
      options.insert(.allowBluetooth)
      #endif
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
      try session.setActive(true)
      preferSpeakerIfNoExternalRoute(session)
      let graph = AVAudioEngine()
      let mic = graph.inputNode
      // Voice processing is optional. Report the effective state, not the request.
      try? mic.setVoiceProcessingEnabled(true)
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
          guard let self, self.active == id, let engine = self.engine else { return }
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
        object: session, queue: .main) { note in
          if let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
             type == AVAudioSession.InterruptionType.began.rawValue { end() }
        })
      observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification,
        object: session, queue: .main) { [weak self] note in
          guard let self, self.active == id,
                let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
          if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue ||
             reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue {
            end()
          } else if reason == AVAudioSession.RouteChangeReason.categoryChange.rawValue ||
                    reason == AVAudioSession.RouteChangeReason.override.rawValue {
            self.preferSpeakerIfNoExternalRoute(session)
          }
        })
      return ["input": session.currentRoute.inputs.first?.portName ?? "",
              "output": session.currentRoute.outputs.first?.portName ?? ""]
    } catch {
      stop(id)
      throw error
    }
  }

  // Use the same play-and-record engine as the mic. The player's mixer
  // resamples to the current route. Report device playback, not scheduling.
  func play(_ id: String, pcm: String, played: @escaping () -> Void) throws {
    guard active == id, let player = speaker, engine?.isRunning == true,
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
