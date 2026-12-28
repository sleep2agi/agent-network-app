import { useChatTheme, chatStyles } from './chat-theme';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { appFetch } from './app-fetch';
import { colors as appColors, onThemeChange, spacing, radius } from './theme';
import { useBubbleInk } from './bubble-ink';
import { downloadImageObjectUrl, saveImageObjectUrl } from './web-image-download';
import { chooseSavePath, isTauriDesktop, revealInFolder, saveToDownloads, displayDownloadPath } from './desktop-download';
import { harmonyDownloadFile, harmonyOpenLocalFile, harmonySaveBytes, hasHarmonyFileBridge, hasHarmonySaveBytesBridge } from './harmony-bridge';
import { openLocalNodeFile, readLocalNodeBinary, revealLocalNodeFile, type LocalNodeFileRef } from './local-node-attachments';
import { useTranslation } from './i18n-react';
import './i18n-chat';

/** Tauri 的 WebView 里 <a download> 不落盘(Vincent 2026-09-07):走 Rust 写进「下载」目录;
 *  鸿蒙 ArkWeb 里 <a download> 也不落盘:走原生 DocumentViewPicker 另存为;
 *  点 → 另存为对话框选位置,⌥/Alt 点 → 直接存到下载。返回落盘路径(浏览器下载/取消时为 null)。
 *  多图气泡的预览层也用它(方格里放不下「下载原图」那一行)。 */
export const saveObjectUrlOriginal = async (url: string, name: string, direct = false): Promise<string | null> => {
  if (hasHarmonySaveBytesBridge()) {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const saved = await harmonySaveBytes({ bytes, fileName: name });
    return saved || null;
  }
  if (!isTauriDesktop()) { saveImageObjectUrl(url, name); return null; }
  let target: string | null | undefined;
  if (!direct) { target = await chooseSavePath(name).catch(() => undefined); if (target === null) return null; }
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  return saveToDownloads(name, bytes, target ?? null);
};

export default function AuthedWebThumb({
  uri,
  name,
  mime,
  token,
  onPress,
  compact = false,
  fill = false,
  localFile,
  localOnly = false,
  hasHubCopy = true,
}: {
  uri: string;
  name: string;
  mime?: string;
  token: string;
  onPress: (objectUrl: string) => void;
  /** 多图气泡的方格:84×84 cover,不带「下载原图」行(点开预览里下载)。 */
  compact?: boolean;
  /** 撑满父容器方格(width/height 100%, cover 居中裁切),用于聊天搜索「图片/视频」网格。 */
  fill?: boolean;
  /** #6012 — 本机节点图片直读：优先走 Rust `read_local_node_binary`，零走 Hub/S3。 */
  localFile?: LocalNodeFileRef;
  localOnly?: boolean;
  hasHubCopy?: boolean;
}) {
  const { colors } = useChatTheme();
  const styles = useStyles(appStyles);
  const { t } = useTranslation();
  const ink = useBubbleInk('link');
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loadedLocally, setLoadedLocally] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const saveOriginal = async (url: string, direct = false) => {
    try {
      if (hasHarmonyFileBridge()) {
        const saved = await harmonyDownloadFile({ url: uri, token, fileName: name, mimeType: mime, mode: 'save' });
        if (saved) setSavedPath(saved);
        return;
      }
      const saved = await saveObjectUrlOriginal(url, name, direct);
      if (saved) setSavedPath(saved);
    } catch (reason) {
      setError(`保存失败(${reason instanceof Error ? reason.message : String(reason)})`);
    }
  };

  useEffect(() => {
    let live = true;
    let allocated: string | null = null;
    // A profile/Hub switch must blank the old authenticated pixels before the
    // new request resolves; otherwise one render can expose the prior profile.
    setObjectUrl(null);
    setLoadedLocally(false);
    setError(null);

    (async () => {
      if (localFile) {
        const direct = await readLocalNodeBinary(localFile.cfg, localFile.nodeId, localFile.relPath);
        if (!live) return;
        if (direct.matched && direct.ok) {
          const blobUrl = URL.createObjectURL(new Blob([new Uint8Array(direct.bytes)], { type: direct.mime || mime || 'image/png' }));
          allocated = blobUrl;
          setLoadedLocally(true);
          setObjectUrl(blobUrl);
          return;
        }
        if (localOnly && !hasHubCopy) {
          setError(direct.matched ? direct.message : t('chat.file.localImageMissing'));
          return;
        }
      }
      if (!hasHubCopy || !uri) {
        if (live) setError(t('chat.file.localOnlyRemote'));
        return;
      }
      const url = await downloadImageObjectUrl(appFetch, uri, token, name, undefined, mime);
      allocated = url;
      if (live) setObjectUrl(url);
      else URL.revokeObjectURL(url);
    })().catch(reason => {
      if (!live) return;
      const detail = reason instanceof Error ? reason.message : String(reason ?? '');
      setError(detail ? `图片加载失败（${detail}）` : '图片加载失败');
    });
    return () => {
      live = false;
      if (allocated) URL.revokeObjectURL(allocated);
    };
  }, [uri, token, name, mime, attempt, localFile?.nodeId, localFile?.relPath, localOnly, hasHubCopy]);

  const compactChrome = compact || fill;

  if (error) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} 加载失败，点击重试`}
        style={fill ? styles.fill : compact ? styles.compact : styles.failed}
        onPress={() => { setError(null); setAttempt(value => value + 1); }}
      >
        <Text style={styles.failedIcon}>↻</Text>
        {compactChrome ? null : <Text style={styles.name} numberOfLines={1}>{name}</Text>}
        <Text style={styles.failedText}>{compactChrome ? '点击重试' : `${error} · 点击重试`}</Text>
      </Pressable>
    );
  }
  if (!objectUrl) {
    return <View style={fill ? styles.fill : compact ? styles.compact : styles.thumb}><ActivityIndicator size="small" color={colors.textMuted} /></View>;
  }
  if (compactChrome) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`预览 ${name}`}
        style={fill ? styles.fill : undefined}
        onPress={() => onPress(objectUrl)}
      >
        <Image source={{ uri: objectUrl }} style={fill ? styles.fillImg : styles.compact} resizeMode="cover" />
      </Pressable>
    );
  }
  if (loadedLocally && localFile) {
    return (
      <View style={styles.imageCard} testID={`authed-web-thumb-local-${name}`}>
        <Pressable accessibilityRole="button" accessibilityLabel={`预览 ${name}`} onPress={() => onPress(objectUrl)}>
          <Image source={{ uri: objectUrl }} style={styles.thumb} resizeMode="contain" />
        </Pressable>
        <View style={{ flexDirection: 'row', gap: 14, marginTop: spacing.xs }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('chat.file.localImageOpen')} ${name}`}
            testID="authed-web-thumb-local-open"
            hitSlop={6}
            onPress={() => { void openLocalNodeFile(localFile.cfg, localFile.nodeId, localFile.relPath).catch(() => undefined); }}
          >
            <Text style={[styles.download, { marginTop: 0 }, ink]}>{t('chat.file.localImageOpen')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('chat.file.reveal')} ${name}`}
            testID="authed-web-thumb-local-reveal"
            hitSlop={6}
            onPress={() => { void revealLocalNodeFile(localFile.cfg, localFile.nodeId, localFile.relPath).catch(() => undefined); }}
          >
            <Text style={[styles.download, { marginTop: 0 }, ink]}>{t('chat.file.reveal')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  return (
    <View style={styles.imageCard}>
      <Pressable accessibilityRole="button" accessibilityLabel={`预览 ${name}`} onPress={() => onPress(objectUrl)}>
        <Image source={{ uri: objectUrl }} style={styles.thumb} resizeMode="contain" />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`下载 ${name}`}
        hitSlop={6}
        onPress={(e: any) => { void saveOriginal(objectUrl, !!(e?.nativeEvent?.altKey ?? e?.altKey)); }}
      >
        <Text style={[styles.download, ink]}>{savedPath ? `✓ 已保存到 ${displayDownloadPath(savedPath)}` : '↓ 下载原图'}</Text>
      </Pressable>
      {savedPath ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => {
            void (hasHarmonyFileBridge()
              ? harmonyOpenLocalFile({ path: savedPath, fileName: name, mimeType: mime })
              : revealInFolder(savedPath)
            ).catch(() => undefined);
          }}
        >
          <Text style={[styles.download, ink]}>{hasHarmonyFileBridge() ? '打开预览' : '在文件夹中显示'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const makeStyles = (colors = appColors) => StyleSheet.create({
  imageCard: { alignItems: 'flex-start' },
  compact: { width: 84, height: 84, backgroundColor: colors.inputBg, alignItems: 'center', justifyContent: 'center' },
  fill: { flex: 1, width: '100%', height: '100%', backgroundColor: colors.inputBg, alignItems: 'center', justifyContent: 'center' },
  fillImg: { flex: 1, width: '100%', height: '100%', backgroundColor: colors.inputBg },
  thumb: {
    width: 180,
    height: 180,
    borderRadius: radius.thumb, overflow: 'hidden',
    marginTop: spacing.sm,
    backgroundColor: colors.inputBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  failed: {
    width: 180,
    height: 112,
    borderRadius: radius.thumb,
    marginTop: spacing.sm,
    padding: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.inputBg,
    borderColor: colors.border,
    borderWidth: 1,
  },
  failedIcon: { color: colors.failed, fontSize: 22, marginBottom: 4 },
  name: { color: colors.text, fontSize: 12, maxWidth: 156 },
  failedText: { color: colors.failed, fontSize: 11, marginTop: 3 },
  download: { color: colors.accent, fontSize: 12, marginTop: spacing.xs },
});

const useStyles = chatStyles(({ colors }) => makeStyles(colors));
let appStyles = makeStyles();
onThemeChange(() => { appStyles = makeStyles(); });
