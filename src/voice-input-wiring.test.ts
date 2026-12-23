// ck-style (self-executing; run by scripts/run-tests.mjs). 语音输入的接线契约:
// 聊天页麦克风、「去设置」路由、设置分类、原生权限(安卓/iOS/macOS)、桌面钥匙串命令、
// 以及「不打日志」—— 这些只在真机上才会露馅,在源码层先钉住。
import { readFileSync } from 'node:fs';
import { filterSettings, SETTINGS_CATEGORIES } from './settings-model';

let p = 0, t = 0;
const ck = (name: string, cond: boolean) => { t++; if (cond) { p++; console.log(`✅ ${name}`); } else console.log(`❌ ${name}`); };
const read = (f: string) => readFileSync(f, 'utf8');

const chat = read('src/ChatScreen.tsx');
const app = read('App.tsx');
const settings = read('src/SettingsScreen.tsx');
const hook = read('src/useVoiceInput.ts');
const recorder = read('src/useVoiceRecorder.ts');
const store = read('src/voice-credentials.ts');
const lib = read('src-tauri/src/lib.rs');

// ── 聊天页 ──
ck('ChatScreen 用 useVoiceInput', chat.includes("import { useVoiceInput } from './useVoiceInput'") && /const voice = useVoiceInput\(/.test(chat));
const ivtAt = chat.indexOf('const insertVoiceText = (text: string) => {');
const ivt = chat.slice(ivtAt, chat.indexOf('\n  };', ivtAt));
ck('识别结果经 insertVoiceText 进草稿(setDraft),不走 submit', /onInsert: text => \{\s*insertVoiceText\(text\);\s*\}/.test(chat) && ivtAt > 0 && !ivt.includes('submit('));
ck('大条:插到草稿卡片的选区 + afterRecognized(不聚焦),详见 voice-draft-cursor.test.ts', /if \(!refocusAfterInsert\(source\)\) \{\s*draftRef\.current = r\.value;\s*setDraft\(r\.value\);\s*placeCursor\(r\.cursor\);\s*applyComposerTransition\(afterRecognized\(\)\);\s*return;\s*\}/.test(ivt));
ck('输入框麦克风 / 桌面麦克风:insertAtSelection 插到冻结的选区,详见 voice-insert-at-cursor.test.ts', ivt.includes('insertAtSelection(draftRef.current, text, voiceInsertTarget(source, frozen))'));
const rowAt = chat.indexOf('<View style={[styles.inputRow,');
const mobileRow = chat.slice(rowAt, chat.indexOf('{plusMenuOpen ? (', rowAt));
const toggleAt = mobileRow.indexOf('<ComposerModeToggle');
const plusAt = mobileRow.indexOf("plusEvent('toggle')");
ck('手机:切换按钮在输入行最左边(＋ 之前)', toggleAt > 0 && plusAt > toggleAt);
ck('手机:切换按钮只在 voice.available 时画', /\{voice\.available \? <ComposerModeToggle mode=\{inputMode\} onToggle=\{toggleInputMode\} disabled=\{voiceBusy\} \/> : null\}/.test(mobileRow));
ck('手机:语音模式 = 整条「按住 说话」代替输入框', /\{voiceMode \? <VoiceHoldBar voice=\{voice\} handlers=\{voiceHandlersFor\('holdBar'\)\} \/> : \(\s*<TextInput/.test(mobileRow));
// 微信式(composer-row-layout.ts):右侧一格在语音模式下显示 ＋,不是发送键 —— 判定本身在 composer-row-layout.test.ts。
ck('手机:语音模式下右侧不是发送键(右格判定带 voiceMode)', chat.includes('composerRightSlot({ draft, attachmentCount: attached.length, voiceMode })') && mobileRow.includes('slot={rightSlot}'));
ck('手机:输入框里没有任何麦克风(桌面 VoiceMicButton / 已去掉的框内小麦克风都不在)', !mobileRow.includes('<VoiceMicButton') && !chat.includes('VoiceFieldMic') && !chat.includes('inputWithFieldMic') && !chat.includes('inputWithMic') && !chat.includes('styles.inputMic'));
{
  // owner:键盘模式左边 🔊 切换 + 框内 🎤 重复,微信只有左边那个 —— 手机输入行里语音入口恰好一个。
  const entries = [
    (mobileRow.match(/<ComposerModeToggle\b/g) ?? []).length,
    (mobileRow.match(/<VoiceMicButton\b/g) ?? []).length,
    (mobileRow.match(/<VoiceFieldMic\b/g) ?? []).length,
    (mobileRow.match(/voiceHandlersFor\('(?!holdBar)/g) ?? []).length,
  ];
  ck(`手机输入行恰好一个语音入口(左边 🔊/⌨ 切换;大条是它切出来的,不另算):${entries.join('/')}`, entries[0] === 1 && entries[1] === 0 && entries[2] === 0 && entries[3] === 0);
  ck('手机输入行里 voiceHandlersFor 只挂在大条上', (mobileRow.match(/voiceHandlersFor\(/g) ?? []).length === 1 && mobileRow.includes("voiceHandlersFor('holdBar')"));
}
ck('voiceMode 只在非桌面 + available + 用户选了语音时成立', chat.includes("const voiceMode = !desktop && voice.available && inputMode === 'voice';"));
ck('切换写入每设备偏好;启动时读回', chat.includes('void saveComposerInputMode(next);') && chat.includes('void loadComposerInputMode().then(setInputMode)'));
ck('切到语音:收 ＋ 面板、收键盘', /if \(next === 'voice'\) \{\s*if \(plusOpenRef\.current\) plusEvent\('toggle'\);[\s\S]{0,120}Keyboard\.dismiss\(\);/.test(chat));
const desktopBar = chat.slice(chat.indexOf('<View style={styles.desktopToolbarRight}>'), chat.indexOf('styles.desktopSend,'));
ck('桌面:麦克风仍在工具栏、发送左边(点一下开始,desktop-voice-bar-model.ts)', desktopBar.includes('<DesktopMicButton voice={voice} onPress={desktopMicClick} />'));
ck('桌面:麦克风只在 voice.available 时画', (chat.match(/voice\.available \? <DesktopMicButton/g) ?? []).length === 1 && !chat.includes('<VoiceMicButton'));
ck('录音浮层:手机 = 微信式(holdOverlayOn);#463 的卡片只在非手机的 phoneOverlay 布局(窄桌面窗口)出现;「去设置」提示条挂上了', chat.includes('{holdOverlayOn ? <VoiceHoldOverlay voice={voice} layout={holdLayout} /> : null}') && chat.includes("{voiceSurface(desktop) === 'phoneOverlay' ? <VoiceRecordingOverlay voice={voice} bottom={88 + composerInset} hidden={holdOverlayOn} /> : null}") && chat.includes('<VoiceSettingsPrompt voice={voice} onOpenSettings={onOpenVoiceSettings} />'));
ck('提示走现有 composerNotice(手机的「说话时间太短」改由按住浮层居中提示)', chat.includes("onNotice: text => { if (holdLayoutRef.current && text === TOO_SHORT_NOTICE) return; setComposerNotice(text); },"));

// ── 「去设置」路由 ──
const routes = app.match(/onOpenVoiceSettings=\{\(\) => \{ rememberSettingsCategory\('voice'\); setScreen\(\{ name: 'settings' \}\); \}\}/g) ?? [];
ck('手机单栏/双栏(聊天)+ 手机任务页仍在当前窗口打开设置·语音输入', routes.length === 3);
ck('桌面「去设置」把语音分类交给独立设置窗口', app.includes("void openSettingsWindow('voice')"));
// 任务描述的语音输入也有「去设置」:手机任务页走当前窗口,桌面任务页和桌面聊天一样开独立设置窗口。
const taskMounts = app.split('<TasksScreen').slice(1).map(rest => rest.slice(0, rest.indexOf('/>')));
ck('两处任务页都传 onOpenVoiceSettings(手机:当前窗口;桌面:独立设置窗口)', taskMounts.length === 2
  && taskMounts.some(m => !m.includes(' desktop ') && m.includes("onOpenVoiceSettings={() => { rememberSettingsCategory('voice'); setScreen({ name: 'settings' }); }}"))
  && taskMounts.some(m => m.includes(' desktop ') && m.includes("void openSettingsWindow('voice')")));
const detached = app.slice(app.indexOf('testID="dedicated-chat-window"'), app.indexOf('<DesktopMessageListener cfg={cfg} />'));
ck('独立聊天窗口不传(那里没有设置页,提示条改为说明位置)', !detached.includes('onOpenVoiceSettings'));

// ── 设置分类 ──
const voiceCat = SETTINGS_CATEGORIES.find(c => c.key === 'voice');
ck('设置里有「语音输入」分类', voiceCat?.label === '语音输入');
ck('搜「豆包」「语音」「asr」都能找到', ['豆包', '语音', 'asr', 'access token'].every(q => filterSettings(q, {}).some(c => c.key === 'voice')));
ck('手机/桌面有,纯网页没有(没有安全存储)', ['android', 'ios', 'desktop'].every(pf => filterSettings('', {}, undefined, pf as any).some(c => c.key === 'voice')) && !filterSettings('', {}, undefined, 'web').some(c => c.key === 'voice'));
ck('SettingsScreen 渲染 VoiceSettingsSection', settings.includes("sectionsToRender.includes('voice')") && settings.includes('<VoiceSettingsSection'));

// ── 原生权限 ──
const appJson = JSON.parse(read('app.json'));
const audioPlugin = (appJson.expo.plugins as unknown[]).find(pl => Array.isArray(pl) && pl[0] === 'expo-audio') as [string, Record<string, unknown>] | undefined;
ck('app.json 注册 expo-audio 插件(→ RECORD_AUDIO / NSMicrophoneUsageDescription)', !!audioPlugin && audioPlugin[1].recordAudioAndroid === true && typeof audioPlugin[1].microphonePermission === 'string');
ck('开启后台录音/后台播放(支持锁屏与退后台实时通话 #6658)', audioPlugin?.[1].enableBackgroundRecording === true && audioPlugin?.[1].enableBackgroundPlayback === true);
const pkg = JSON.parse(read('package.json'));
ck('expo-audio 钉在 SDK 56(~56.x)', /^~56\./.test(pkg.dependencies['expo-audio'] ?? ''));
const macPurpose = read('src-tauri/Info.plist').match(/<key>NSMicrophoneUsageDescription<\/key>\s*<string>([^<]+)<\/string>/)?.[1];
for (const [platform, purpose] of [['iOS', audioPlugin?.[1].microphonePermission], ['macOS', macPurpose]]) {
  ck(`${platform} 麦克风授权同时说明语音输入、通话与转写服务`,
    typeof purpose === 'string' && ['语音输入', '通话', '语音服务'].every(use => purpose.includes(use)));
  ck(`${platform} 麦克风授权区分标准通话的自动发送与 Grok Voice 的手动确认`,
    typeof purpose === 'string' && /标准通话[^。]*自动发送/.test(purpose) && /Grok Voice[^。]*点按确认/.test(purpose));
}
ck('iOS 与 macOS 的麦克风授权提示一致', macPurpose === audioPlugin?.[1].microphonePermission);
ck('macOS hardened runtime 有 audio-input entitlement', read('src-tauri/Entitlements.plist').includes('<key>com.apple.security.device.audio-input</key>'));
const tauriConf = JSON.parse(read('src-tauri/tauri.conf.json'));
ck('tauri.conf.json 引用 Entitlements.plist', tauriConf.bundle.macOS.entitlements === './Entitlements.plist');

// ── 桌面钥匙串命令:前端 invoke 名 == Rust 注册名 ──
for (const cmd of ['save_voice_credentials', 'load_voice_credentials', 'clear_voice_credentials']) {
  ck(`${cmd}:前端调用、Rust 定义、generate_handler 注册三处一致`, store.includes(`'${cmd}'`) && lib.includes(`fn ${cmd}(`) && new RegExp(`generate_handler!\\[[\\s\\S]*\\b${cmd},`).test(lib));
}
ck('桌面凭据走 keyring(与登录 token 同 service)', /keyring::Entry::new\(SESSION_SERVICE, VOICE_CREDENTIALS_ACCOUNT\)/.test(lib));
ck('手机凭据走 SecureStore', /SecureStore\.setItemAsync\(KEY, json\)/.test(store));
ck('纯网页不退回 localStorage 存密钥', !/localStorage\s*[.[]/.test(store));

// ── 录音:两条路 ──
ck('手机:expo-audio AudioStream 16 kHz int16', /useAudioStream\(\{\s*sampleRate: TARGET_SAMPLE_RATE,\s*channels: 1,\s*encoding: 'int16'/.test(recorder));
// 开流统一走 mic-device.ts(设置里选的麦克风;唯一 getUserMedia 调用点由 mic-device.test.ts 守)。
ck('桌面/网页:openMicStream(所选麦克风)+ Web Audio', /await openMicStream\(\)/.test(recorder) && read('src/mic-device.ts').includes('md.getUserMedia(') && recorder.includes('createScriptProcessor'));
ck('首次授权弹框打断手势 → 让用户再按一次', recorder.includes('permissionJustGranted: true'));
ck('录音计时器只依赖 recording(电平刷新不会把它一直重建成永不触发)', /dispatchRef\.current\(\{ type: 'tick', now: t \}\); \}, 200\);\s*return \(\) => clearInterval\(id\);\s*\}, \[recording\]\);/.test(hook));
ck('按住期间不让滚动容器抢手势', /onResponderTerminationRequest: \(\) => false/.test(hook));

// ── 🔴 不打日志(音频与密钥) ──
for (const f of ['src/doubao-stream-protocol.ts', 'src/doubao-stream.ts', 'src/voice-stream-policy.ts', 'src/voice-utterance.ts', 'src/voice-prefs.ts', 'src/voice-wav.ts', 'src/doubao-asr.ts', 'src/voice-credentials-model.ts', 'src/voice-credentials.ts', 'src/voice-input-model.ts', 'src/useVoiceInput.ts', 'src/useVoiceRecorder.ts', 'src/VoiceInputUI.tsx', 'src/VoiceSettingsSection.tsx']) {
  ck(`${f} 没有 console.*`, !/\bconsole\.(log|info|warn|error|debug)\b/.test(read(f)));
}
ck('Rust 凭据命令不打日志', !/(println|eprintln|log::)[^\n]*voice/i.test(lib));
const section = read('src/VoiceSettingsSection.tsx');
ck('设置页密钥输入框(API Key、旧版 Access Token)都是 secureTextEntry', (section.match(/secureTextEntry/g) ?? []).length === 2);
ck('设置页保存后清空密钥栏(initialForm)', /setForm\(initialForm\(r\.creds\)\)/.test(section));
ck('设置页不把 creds.accessToken / secretKey 渲染出来', !/\{creds\??\.(accessToken|secretKey)\}/.test(section) && !/value=\{creds/.test(section));

// ── 流式识别 + 设置页(识别模型 / API Key / 高级·旧版控制台)──
{
  const settingsModel = read('src/settings-model.ts');
  ck('设置分类里有「识别模型」一行(手机 + 桌面)', /\{ key: 'mode', label: '识别模型'[^}]*platforms: \['android', 'ios', 'desktop'\] \}/.test(settingsModel));
  ck('搜「流式」「极速版」「边说边出字」能找到语音输入', ['流式', '极速版', '边说边出字', 'api key'].every(q => filterSettings(q, {}).some(c => c.key === 'voice')));
  ck('SettingsScreen 把 mode 行接到 showMode', settings.includes("showMode={show('voice', 'mode')}"));
  ck('识别模型两项的文案', section.includes('MODE_LABELS[m]') && read('src/voice-stream-policy.ts').includes("stream: '流式语音识别（边说边出字）'") && read('src/voice-stream-policy.ts').includes("flash: '录音文件识别·极速版（整段识别）'"));
  const advAt = section.indexOf("{advanced ? (");
  const apiKeyAt = section.indexOf('testID="voice-api-key"');
  const appIdAt = section.indexOf('testID="voice-app-id"');
  const tokenAt = section.indexOf('testID="voice-access-token"');
  ck('默认只有一个 API Key 栏(在「高级」之前)', apiKeyAt > 0 && apiKeyAt < advAt);
  ck('App ID / Access Token 只在「高级 / 旧版控制台」里', appIdAt > advAt && tokenAt > advAt && section.includes("tr('settings.copy.236')") && read('src/i18n-settings.ts').includes('高级 / 旧版控制台 ›'));
    const sectionCode = section.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n'); // 去掉整行注释(注释里说明了为什么去掉)
  ck('界面上不再有 Secret Key', !/Secret Key|secretKey/.test(sectionCode));
  ck('一行帮助:控制台链接 + 开通管理提示', section.includes('openExternal(VOLC_CONSOLE_URL)') && !section.includes('Linking.openURL') && read('src/voice-credentials-model.ts').includes("VOLC_CONSOLE_URL = 'https://console.volcengine.com/speech/app'") && section.includes('tr(CONSOLE_HELP)') && read('src/i18n-settings.ts').includes('在『开通管理』里开通：录音文件识别大模型-极速版 +（可选）流式语音识别大模型'));
  ck('保存新凭据后清掉「流式不可用」记忆', /await saveVoiceCredentials\(r\.creds\);\s*clearStreamUnavailable\(\);/.test(section));
  ck('「测试」按所选识别模型走,流式时实时显示中间结果', section.includes("const route: VoiceMode = mode === 'stream' && streamingSupported(platform) ? 'stream' : 'flash';") && section.includes('newUtterance(route, setInterim, status.configured)') && section.includes('testID="voice-test-interim"'));
  ck('「测试」回退时说明流式为什么失败', section.includes('note: testFallbackNote(u.route, r,'));
  ck('「流式未开通，已使用极速版」提示挂在设置里', section.includes('testID="voice-stream-unavailable"') && section.includes('{settingsText(STREAM_UNAVAILABLE_HINT)}'));
  ck('测试报错按控制台版本点名字段(传 credMode)', section.includes('asrErrorMessage(err.code, err.upstream, credMode)'));
}
{
  ck('RN WebSocket 第三个参数带请求头(new WS(url, null, { headers }))', /return new WS\(url, null, \{ headers \}\) as WsLike;/.test(hook));
  ck('流式只在安卓 / iOS(chooseRoute 按 voicePlatform)', hook.includes('chooseRoute({ mode, platform: voicePlatform(), streamUnavailable: !!streamUnavailable() })') && read('src/voice-stream-policy.ts').includes("return platform === 'android' || platform === 'ios';"));
  ck('按下就建连(u.start()),录音分段推给会话', /u\.start\(\);[^\n]*\n\s*recorder\.setChunkListener\(u\.route === 'stream' \? u\.onChunk : null\);/.test(hook));
  ck('取消 / 松手都会摘掉分段回调', (hook.match(/recorder\.setChunkListener\(null\)/g) ?? []).length >= 3);
  ck('听写与 Web Audio 都把分段交给 emitChunk', recorder.includes('emitChunk(copy, rateRef.current, channelsRef.current)') && recorder.includes('emitChunk(pcm, rateRef.current, 1)'));
  ck('iOS 通话同时收音和播放，保留硬件采样率', recorder.includes("streamOnly && Platform.OS === 'ios'") && recorder.includes('emitChunk(chunk, rate, 1)') && read('modules/anet-call-audio/ios/CallCapture.swift').includes('setCategory(.playAndRecord, mode: .voiceChat'));
  ck('录音浮层画中间结果', read('src/VoiceInputUI.tsx').includes('testID="voice-interim"'));
  ck('流式被记住不可用时,聊天页提示一次', hook.includes('if (r.rememberedNow) optsRef.current.onNotice(STREAM_UNAVAILABLE_HINT);'));
  ck('按下 / 进出区有触感(只在原生)', /hapticFor\(stateRef\.current\.phase, next\.phase\)/.test(hook) && hook.includes("(Platform.OS === 'android' || Platform.OS === 'ios')"));
  ck('触感:按下 = impact Light,进出区 = selection 刻度(复用 expo-haptics)', hook.includes("buzz === 'press' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) : Haptics.selectionAsync()"));
  ck('expo-haptics 钉在 SDK 56(~56.x)', /^~56\./.test(pkg.dependencies['expo-haptics'] ?? ''));
}

console.log(`voice input wiring: ${p}/${t} checks passed`);
process.exit(p === t ? 0 : 1);
