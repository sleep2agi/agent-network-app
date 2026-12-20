import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Pressable, ScrollView, View } from 'react-native';
import { androidShare } from '../modules/anet-share';
import type { PickedImage } from './attach';
import { appendSharedText, fitsDraft, openShareInbox, type ShareItem } from './incoming-share';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { colors, radius, spacing, type as size, weight } from './theme';
import { Text } from './ui-text';
import './i18n-incoming-share';

type Preview = {
  item: ShareItem;
  inbox: ReturnType<typeof openShareInbox>;
  scope: string;
};
const Share = createContext<(Preview & { choose: () => void }) | null>(null);

export function IncomingShareHost({ scope, choose, children }: {
  scope: string; choose: () => void; children: ReactNode;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [beforeLogin, setBeforeLogin] = useState<string | null>(null);
  const { t } = useTranslation();
  useLayoutEffect(() => {
    const source = androidShare;
    if (!source) return;
    setPreview(null);
    setBeforeLogin(null);
    const inbox = openShareInbox(source, item => setPreview(item ? { item, inbox, scope } : null));
    const read = () => {
      if (!scope) setBeforeLogin(source.pendingId());
      else void inbox.receive();
    };
    const event = source.addListener('onShare', read);
    const state = AppState.addEventListener('change', next => { if (next === 'active') read(); });
    read();
    return () => { event.remove(); state.remove(); inbox.close(); };
  }, [scope]);
  return (
    <Share.Provider value={scope && preview?.scope === scope ? { ...preview, choose } : null}>
      {!scope && beforeLogin ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.tonalBg, paddingHorizontal: spacing.md }}>
          <Text style={{ flex: 1, fontSize: size.small, color: colors.textSecondary }}>{t('incomingShare.login')}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('incomingShare.cancel')} testID="share-dismiss-login"
            style={{ padding: spacing.md }} onPress={() => { if (androidShare?.dismiss(beforeLogin)) setBeforeLogin(null); }}>
            <Ionicons name="close" size={18} color={colors.textSecondary} />
          </Pressable>
        </View>
      ) : null}
      {children}
    </Share.Provider>
  );
}

type Destination = {
  name: string;
  draft: string;
  attached: readonly PickedImage[];
  blocked?: boolean;
  busy?: boolean;
  setText: (next: string) => void;
  appendFiles: (files: PickedImage[]) => void;
};

export function IncomingShareBar({ target, picking }: { target?: Destination; picking?: boolean }) {
  const share = useContext(Share);
  const [expanded, expand] = useState<string>();
  const { t } = useTranslation();
  if (!share) return null;
  const { item, inbox, choose } = share;
  const ready = 'files' in item;
  const files = ready ? item.files : [];
  const full = target && !fitsDraft(target.attached, files);
  const canAdd = target && !target.blocked && !full;
  const first = files[0];
  const label = ready ? (first?.fileName || item.text.trim()) : '';
  const open = expanded === item.id;
  const details = ready && (!!first || item.text.length > 40);
  const hint = !target ? t('incomingShare.hint')
    : target.blocked ? t('incomingShare.noPost')
    : full ? t('incomingShare.full') : t('incomingShare.target', { name: target.name });
  const add = () => {
    if (!target || !canAdd || target.busy) return;
    const payload = inbox.claim(item.id);
    if (!payload) return;
    if (payload.text.trim()) target.setText(appendSharedText(target.draft, payload.text));
    if (payload.files.length) target.appendFiles(payload.files);
  };
  return (
    <View testID="share-preview" accessibilityLiveRegion="polite" style={{
      marginHorizontal: spacing.md, marginVertical: spacing.sm, paddingLeft: spacing.md, paddingRight: spacing.xs,
      paddingVertical: spacing.sm, backgroundColor: colors.tonalBg, borderRadius: radius.surface,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Pressable style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40 }}
          testID="share-summary" accessibilityRole={details ? 'button' : undefined}
          disabled={!details} accessibilityState={details ? { expanded: open } : undefined}
          onPress={() => expand(open ? undefined : item.id)}>
          {'loading' in item ? <ActivityIndicator color={colors.accent} /> : (
            <Ionicons name={!ready ? 'alert-circle-outline' : first ? 'document-attach-outline' : 'chatbox-ellipses-outline'} color={colors.accent} size={22} />
          )}
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
              <Text style={{ flexShrink: 1, color: colors.text, fontSize: size.body, fontWeight: weight.strong }}
                numberOfLines={first ? 1 : 2} ellipsizeMode={first ? 'middle' : 'tail'}>
                {ready ? label : 'error' in item ? t('incomingShare.' + item.error) : t('incomingShare.loading')}
              </Text>
              {files.length > 1 ? <Text style={{ color: colors.accent, fontSize: size.small, fontWeight: weight.strong }}>
                {t('incomingShare.files', { count: files.length })}
              </Text> : null}
              {details ? <Ionicons color={colors.textSecondary} name={open ? 'chevron-up' : 'chevron-down'} size={14} /> : null}
            </View>
            {ready ? <Text numberOfLines={2} style={{ marginTop: spacing.xs, fontSize: size.small, color: colors.textSecondary }}>{hint}</Text> : null}
          </View>
        </Pressable>
        <Pressable testID="share-cancel" accessibilityRole="button" accessibilityLabel={t('incomingShare.cancel')}
          onPress={() => inbox.cancel(item.id)} style={{ padding: spacing.sm, minWidth: 40, minHeight: 40, justifyContent: 'center', alignItems: 'center' }}>
          <Ionicons name="close" size={20} color={colors.textSecondary} />
        </Pressable>
      </View>
      {ready && open ? (
        <ScrollView testID="share-details" style={{ maxHeight: 120, marginRight: spacing.sm, marginTop: spacing.sm,
          borderRadius: radius.item, backgroundColor: colors.card }} contentContainerStyle={{ gap: spacing.sm, padding: spacing.sm }}>
          {files.map((file, index) => <Text key={file.uri} style={{ color: colors.text, fontSize: size.small }}>{index + 1}. {file.fileName}</Text>)}
          {item.text.trim() ? <Text style={{ color: colors.textSecondary, fontSize: size.body }}>{item.text}</Text> : null}
        </ScrollView>
      ) : null}
      {ready && !picking ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.xs, paddingRight: spacing.sm, paddingTop: spacing.xs }}>
          <Pressable accessibilityRole="button" testID="share-choose" onPress={choose}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.md })}>
            <Text style={{ fontSize: size.body, fontWeight: weight.medium, color: colors.accent }}>{t(target ? 'incomingShare.change' : 'incomingShare.pick')}</Text>
          </Pressable>
          {canAdd ? (
            <Pressable accessibilityRole="button" testID="share-add" disabled={target?.busy} onPress={add}
              style={({ pressed }) => ({ opacity: pressed || target?.busy ? 0.6 : 1, minHeight: 40, justifyContent: 'center',
                paddingHorizontal: spacing.lg, borderRadius: radius.control, backgroundColor: colors.accent })}>
              <Text style={{ color: colors.onAccent, fontSize: size.body, fontWeight: weight.strong }}>{t('incomingShare.add')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
