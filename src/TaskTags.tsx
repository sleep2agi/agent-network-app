import { useEffect, useRef, useState } from 'react';
import { ACCEPT_COLUMNS_HEADERS } from './requirement-columns';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { colors, radius } from './theme';
import { t } from './i18n';
import { useTranslation } from './i18n-react';
import './i18n-task-tags';
import './i18n-tag-status';
import { normalizeTags } from './requirement-tags';
import type { Requirement } from './requirements-model';
import { tagFilterAfterPick, type EditPatch } from './task-board-model';
import type { HubConfig } from './api';
import { appFetch } from './app-fetch';
import { noteTagsUsed, setCreatingTag, setManagingTags, setSideMenu, setTaskFilter, useTaskBoard } from './task-board-store';
import { pointerUi } from './pointer-ui';
import { railIconsOnly } from './nav-chrome';
import { tagPathRows } from './task-tree';
import { Ionicons } from './icons';
import { canManageTags, catalogFromHub, localTagCounts, tagFilterEntries, tagSuggestions } from './task-tag-catalog';

export function TaskTagFilter() {
  useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // 双栏(≥700 dp,即折叠屏展开/平板/手机横屏)都用下拉面板:admin 2026-10-25 看板截图里
  // 「全部标签 | ●TMWork客户端(被截断) | 管理标签」—— 横向条在双栏里会被切断,而且和桌面端不一致。
  // 桌面端的标签筛选是竖排列表,这里对齐桌面。
  const wide = useWindowDimensions().width >= 700;
  const items = useTaskBoard(s => s.items), filter = useTaskBoard(s => s.filter);
  const colorsOf = useTaskBoard(s => s.tagCatalog?.colors);
  const tagParents = useTaskBoard(s => s.tagCatalog?.parents ?? null);
  const catalogTags = useTaskBoard(s => s.tagCatalog?.tags ?? null);
  // #2139:卡片上的标签 + 授权可见的祖先(父标签零直属卡也能选,选中后命中原后代)。
  const tags = tagFilterEntries(items, catalogTags, tagParents);
  const manage = useTaskBoard(s => canManageTags(s.capabilities, s.tagCatalog));
  const q = query.trim().toLocaleLowerCase();
  const shown = wide && q ? tags.filter(x => x.toLocaleLowerCase().includes(q)) : tags;
  if (wide) {
    return <View style={{ maxWidth: 260 }}>
      <Pressable
        testID="task-tags-filter"
        accessibilityRole="button"
        onPress={() => { setOpen(!open); if (open) setQuery(''); }}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, borderWidth: 1, borderColor: filter.tag || filter.untagged ? colors.accent : colors.border, borderRadius: radius.control, backgroundColor: colors.card }}
      >
        <Text numberOfLines={1} style={{ color: filter.tag || filter.untagged ? colors.accent : colors.text }}>{filter.untagged ? t('tagStats.untagged') : filter.tag || t('tags.title')}</Text>
        <Text style={{ color: colors.textMuted, marginLeft: 'auto' }}>▾</Text>
      </Pressable>
      {open ? (
        // 点面板外面就关掉(其他下拉都是这个行为;折叠屏上很容易点了别处还以为没反应)。
        <Pressable accessibilityRole="button" accessibilityLabel={t('tags.title')} onPress={() => { setOpen(false); setQuery(''); }} style={{ position: 'absolute', top: -6, left: -6, right: -6, height: 400, zIndex: 25 }} testID="task-tags-scrim" />
      ) : null}
      {open ? (
        <View testID="task-tags-panel" style={{ position: 'absolute', top: 48, left: 0, width: 260, zIndex: 30, padding: 6, gap: 4, borderRadius: radius.control, backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t('tags.title')}
            placeholderTextColor={colors.textMuted}
            style={{ minHeight: 36, paddingHorizontal: 8, color: colors.text, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.control }}
            testID="task-tags-search"
          />
          <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={{ gap: 2 }} keyboardShouldPersistTaps="handled">
            {['', ...shown].map(tag => (
              <Pressable
                key={tag || 'all'}
                testID={`task-tags-pick-${tag || 'all'}`}
                accessibilityRole="button"
                onPress={() => { setTaskFilter(tagFilterAfterPick(filter, tag, tagParents)); setOpen(false); setQuery(''); }}
                style={{ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, borderRadius: radius.item, backgroundColor: (filter.tag === tag || (!tag && filter.untagged)) ? colors.subtleFill : 'transparent' }}
              >
                {tag && colorsOf?.[tag] ? <View style={{ width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colorsOf[tag] }} /> : null}
                <Text style={{ color: colors.text }} numberOfLines={1}>{tag || t('tags.all')}</Text>
              </Pressable>
            ))}
            {shown.length === 0 && tags.length > 0 ? <Text style={{ color: colors.textMuted, padding: 8 }}>{t('tags.none')}</Text> : null}
          </ScrollView>
          {manage ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
              {/* admin 2026-10-26:项目和标签的新建入口要成对 —— 手机上也能直接新建标签。 */}
              <Pressable testID="task-tags-create" accessibilityRole="button" onPress={() => { setOpen(false); setCreatingTag(null); }} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 10 }}><Text style={{ color: colors.accent }}>{t('tags.create')}</Text></Pressable>
              <Pressable testID="task-tags-manage" accessibilityRole="button" onPress={() => { setOpen(false); setManagingTags(true); }} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 10 }}><Text style={{ color: colors.accent }}>{t('tags.manage')}</Text></Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>;
  }
  const tagActive = !!(filter.tag || filter.untagged);
  return <View style={{ maxWidth: 260 }}>
    <Pressable testID="task-tags-filter" accessibilityRole="button" hitSlop={6} onPress={() => setOpen(!open)} style={{ height: 28, paddingHorizontal: 9, borderRadius: radius.pill, borderWidth: 1, borderColor: tagActive ? colors.accent : colors.border, backgroundColor: tagActive ? colors.accent + '14' : colors.card, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Ionicons name="pricetag-outline" size={12} color={tagActive ? colors.accent : colors.textMuted} />
      <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '500', color: tagActive ? colors.accent : colors.textSecondary }}>{filter.untagged ? t('tagStats.untagged') : filter.tag || t('tags.title')}</Text>
      <Ionicons name="chevron-down" size={11} color={tagActive ? colors.accent : colors.textMuted} />
    </Pressable>
    {open ? (
      // 标签可以有几十个:把「管理标签」钉在滚动的标签条外面,否则它永远在列表最右端、
      // 折叠屏上要横滑很久才看得到(admin 2026-10-24:「没有管理标签的功能,有管理项目那个功能」)。
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
        <ScrollView horizontal style={{ maxHeight: 34, flexShrink: 1 }} contentContainerStyle={{ gap: 6 }}>{['', ...tags].map(tag => <Pressable key={tag} testID={`task-tags-pick-${tag || 'all'}`} accessibilityRole="button" hitSlop={4} onPress={() => { setTaskFilter(tagFilterAfterPick(filter, tag, tagParents)); setOpen(false); }} onLongPress={!pointerUi() ? (tag && manage ? e => { setOpen(false); setSideMenu({ kind: 'tag', key: tag, x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, touch: true }); } : undefined) : undefined} style={{ height: 28, paddingHorizontal: 9, justifyContent: 'center', backgroundColor: colors.subtleFill, borderRadius: radius.control }}><View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>{tag && colorsOf?.[tag] ? <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: colorsOf[tag] }} /> : null}<Text style={{ color: colors.text, fontSize: 12 }}>{tag || t('tags.all')}</Text></View></Pressable>)}
        </ScrollView>
        {manage ? <Pressable testID="task-tags-create" accessibilityRole="button" hitSlop={4} onPress={() => { setOpen(false); setCreatingTag(null); }} style={{ height: 28, paddingHorizontal: 8, justifyContent: 'center' }}><Text style={{ color: colors.accent, fontSize: 12 }}>{t('tags.create')}</Text></Pressable> : null}
        {manage ? <Pressable testID="task-tags-manage" accessibilityRole="button" hitSlop={4} onPress={() => { setOpen(false); setManagingTags(true); }} style={{ height: 28, paddingHorizontal: 8, justifyContent: 'center' }}><Text style={{ color: colors.accent, fontSize: 12 }}>{t('tags.manage')}</Text></Pressable> : null}
      </View>
    ) : null}
  </View>;
}

export function TaskTagChips({ tags }: { tags?: readonly string[] }) {
  // 设过颜色的标签带一个同色小点(颜色来自 Hub 的标签目录;没设 / 旧 Hub = 与原来一样的灰底)。
  const colorsOf = useTaskBoard(s => s.tagCatalog?.colors);
  if (!tags?.length) return null;
  return <View testID="task-tag-chips" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, maxWidth: '100%' }}>
    {tags.map(tag => <View key={tag} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 20, backgroundColor: colors.subtleFill, borderRadius: radius.item, paddingHorizontal: 6, maxWidth: '100%' }}>{colorsOf?.[tag] ? <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: colorsOf[tag] }} /> : null}<Text numberOfLines={1} style={{ flexShrink: 1, color: colors.textSecondary, fontSize: 11 }}>{tag}</Text></View>)}
  </View>;
}

/**
 * 标签输入 + 补全(新建和详情共用):已有标签按「前缀 → 包含、用量多的在前」排,回车 / 点「添加」建新标签,
 * 点候选直接加上。choices 来自 Hub 的标签目录(没有就是当前列表里出现过的)。
 */
export function TagInputField({ tags, choices, counts, disabled, onAdd, testPrefix }: {
  tags: readonly string[];
  choices: readonly string[];
  counts: Readonly<Record<string, number>>;
  disabled?: boolean;
  onAdd: (tag: string) => void;
  testPrefix: string;
}) {
  useTranslation();
  const [input, setInput] = useState('');
  const [focused, setFocused] = useState(false);
  const suggestions = tagSuggestions(choices, counts, tags, input, 8);
  const add = (tag: string) => { if (!tag.trim()) return; onAdd(tag); setInput(''); };
  return <View style={{ gap: 4 }}>
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <TextInput testID={`${testPrefix}-tag-input`} accessibilityLabel={t('tags.input')} placeholder={t('tags.input')} placeholderTextColor={colors.textMuted} value={input} onChangeText={setInput} editable={!disabled} onFocus={() => setFocused(true)} onBlur={() => setTimeout(() => setFocused(false), 150)} onSubmitEditing={() => add(input)} maxLength={20} style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 10, borderWidth: 1, borderColor: colors.border, borderRadius: radius.control, color: colors.text }} />
      <Pressable testID={`${testPrefix}-tag-add`} accessibilityRole="button" disabled={disabled || !input.trim()} onPress={() => add(input)} style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', opacity: disabled || !input.trim() ? 0.5 : 1 }}><Text style={{ color: colors.accent }}>{t('tags.add')}</Text></Pressable>
    </View>
    {(focused || input) && suggestions.length ? <View testID={`${testPrefix}-tag-options`} accessibilityLabel={t('tags.suggest')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {suggestions.map(tag => <Pressable key={tag} testID={`${testPrefix}-tag-option-${tag}`} accessibilityRole="button" disabled={disabled} onPress={() => add(tag)} style={{ minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, borderRadius: radius.control, borderWidth: 1, borderColor: colors.border, maxWidth: '100%' }}><Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text }}>{tag}</Text>{counts[tag] ? <Text style={{ color: colors.textMuted, fontSize: 11 }}>{counts[tag]}</Text> : null}</Pressable>)}
    </View> : null}
  </View>;
}

/** 补全用的标签目录:Hub 的(含用量)优先,读不到就用当前列表里出现过的。 */
export function useTagChoices(): { choices: string[]; counts: Record<string, number> } {
  const catalog = useTaskBoard(s => s.tagCatalog);
  const items = useTaskBoard(s => s.items);
  if (catalog) return { choices: catalog.tags, counts: catalog.counts };
  const local = localTagCounts(items);
  return { choices: [...local.keys()], counts: Object.fromEntries(local) };
}

export default function TaskTags({ cfg, item, onSave }: { cfg: HubConfig; item: Requirement; onSave: (patch: EditPatch) => Promise<string | null> }) {
  useTranslation();
  const [fetched, setFetched] = useState<{ tags: string[]; counts: Record<string, number>; parents?: Record<string, string | null> } | null>(null);
  const [error, setError] = useState(''), [loadFailed, setLoadFailed] = useState(false), [saving, setSaving] = useState(false);
  const busy = useRef(false), live = useRef(true);
  const board = useTaskBoard(s => s.tagCatalog);
  const local = useTagChoices();
  useEffect(() => {
    live.current = true;
    // 看板已经读到了目录就不再单独读(详情单独打开时 —— 比如弹出窗口 —— 才读)。
    if (board || item.tags === undefined) return () => { live.current = false; };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    void appFetch(`${cfg.serverUrl}/api/requirements/tags${cfg.networkId ? `?network_id=${encodeURIComponent(cfg.networkId)}` : ''}`, { headers: { Authorization: `Bearer ${cfg.token}`, ...ACCEPT_COLUMNS_HEADERS }, signal: ctrl.signal })
      .then(async res => { if (!res.ok) throw new Error(); const cat = catalogFromHub(await res.json()); if (live.current) setFetched(cat ? { tags: cat.tags, counts: cat.counts, parents: cat.parents } : { tags: [], counts: {} }); })
      .catch(() => { if (live.current) setLoadFailed(true); }).finally(() => clearTimeout(timer));
    return () => { live.current = false; ctrl.abort(); clearTimeout(timer); };
  }, [cfg.serverUrl, cfg.token, cfg.networkId, item.id, !!board]);
  const tags = item.tags ?? [];
  const choices = board ? board.tags : [...new Set([...(fetched?.tags ?? []), ...local.choices])];
  const counts = board ? board.counts : { ...local.counts, ...(fetched?.counts ?? {}) };
  const save = async (next: string[]) => {
    if (busy.current || item.tags === undefined) return;
    const valid = normalizeTags(next);
    if (!valid) { setError('tags.invalid'); return; }
    busy.current = true; setSaving(true); setError('');
    try {
      const failed = await onSave({ tags: valid });
      if (!live.current) return;
      if (failed) setError(failed === 'invalid_tags' ? 'tags.invalid' : 'tags.failed');
      else { noteTagsUsed(valid); setFetched(cur => (cur ? { ...cur, tags: [...new Set([...cur.tags, ...valid])] } : cur)); }
    } catch { if (live.current) setError('tags.failed'); }
    finally { busy.current = false; if (live.current) setSaving(false); }
  };
  return <View testID="req-tags" style={{ gap: 8 }}>
    <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t('tags.title')}</Text>
    {/* 管理员 2026-11-15「这个地方是不是显示标签树比较好,TMWork/xxx/xxx 类似这样」:一行一条路径(根 → 叶),
        卡上也挂着的祖先并进它的子孙那一行、画实色;没挂的祖先画淡色。× 删的是这一行的叶子。 */}
    <View testID="req-tag-paths" style={{ gap: 6 }}>{tagPathRows(tags, board?.parents ?? fetched?.parents).map(row => {
      const leafColor = board?.colors?.[row.tag];
      return <View key={row.tag} testID={`req-tag-path-${row.tag}`} style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', minHeight: 36, paddingLeft: 10, paddingVertical: 2, borderRadius: radius.control, backgroundColor: colors.subtleFill }}>
        {leafColor ? <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: leafColor, marginRight: 6 }} /> : <Ionicons name="pricetag-outline" size={13} color={colors.textMuted} style={{ marginRight: 6 }} />}
        <Text style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, paddingVertical: 6 }}>
          {row.path.map((seg, i) => {
            const leaf = i === row.path.length - 1;
            const strong = leaf || row.onItem.includes(seg);
            return <Text key={seg}>{i ? <Text style={{ color: colors.textMuted }}>{' / '}</Text> : null}<Text style={{ color: strong ? colors.text : colors.textMuted, fontWeight: leaf ? '600' : '400' }}>{seg}</Text></Text>;
          })}
        </Text>
        <Pressable testID={`req-tag-remove-${row.tag}`} disabled={saving} accessibilityRole="button" accessibilityLabel={t('tags.remove', { tag: row.tag })} hitSlop={6} onPress={() => void save(tags.filter(x => x !== row.tag))}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({ minHeight: 36, minWidth: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control, backgroundColor: pressed || hovered ? colors.rowActive : 'transparent' })}>
          <Ionicons name="close" size={14} color={colors.textMuted} />
        </Pressable>
      </View>;
    })}</View>
    {item.tags === undefined ? <Text style={{ color: colors.textMuted }}>{t('tags.unsupported')}</Text> : (
      <TagInputField tags={tags} choices={choices} counts={counts} disabled={saving} onAdd={tag => void save([...tags, tag])} testPrefix="req" />
    )}
    {loadFailed ? <Text style={{ color: colors.textMuted }}>{t('tags.loadingFailed')}</Text> : null}
    {saving ? <Text style={{ color: colors.textMuted }}>{t('tags.saving')}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: colors.failed }}>{t(error)}</Text> : null}
  </View>;
}
