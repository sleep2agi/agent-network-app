/**
 * #6141 (Parent #6136 PR 3) — Read-only Git Worktree metadata card for NodeDetailScreen
 * and safe-delete checkbox option for delete_node confirmation modal.
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-git-worktree';
import type { WorktreeMetadata } from './git-worktree';

export function NodeWorktreeCard({
  metadata,
  testID = 'node-worktree-card',
}: {
  metadata: WorktreeMetadata | null;
  testID?: string;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  // Zero footprint on non-worktree / legacy nodes.
  if (!metadata) return null;

  return (
    <View
      testID={testID}
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <Ionicons name="git-branch-outline" size={15} color={colors.textSecondary} />
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {t('gitWorktree.card.title')}
          </Text>
        </View>
        {metadata.branch ? (
          <View
            testID={`${testID}-branch`}
            style={[styles.branchPill, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}
          >
            <Text
              selectable
              numberOfLines={1}
              ellipsizeMode="middle"
              style={[styles.branchText, { color: colors.text }]}
            >
              {metadata.branch}
            </Text>
          </View>
        ) : null}
      </View>

      {metadata.baseBranch ? (
        <View style={styles.metaRow} testID={`${testID}-base`}>
          <Text style={[styles.metaLabel, { color: colors.textMuted }]}>
            {t('gitWorktree.card.baseBranch')}
          </Text>
          <Text
            selectable
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.metaValue, { color: colors.textSecondary }]}
          >
            {metadata.baseBranch}
          </Text>
        </View>
      ) : null}

      {metadata.sourceRepo ? (
        <View style={styles.metaRow} testID={`${testID}-source-repo`}>
          <Text style={[styles.metaLabel, { color: colors.textMuted }]}>
            {t('gitWorktree.card.sourceRepo')}
          </Text>
          <Text
            selectable
            numberOfLines={2}
            ellipsizeMode="middle"
            style={[styles.metaValue, { color: colors.textSecondary }]}
          >
            {metadata.sourceRepo}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function DeleteNodeWorktreeCheckbox({
  checked,
  onToggle,
}: {
  checked: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  return (
    <View style={[styles.delBox, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}>
      <Pressable
        testID="delete-node-remove-worktree"
        accessibilityRole="checkbox"
        accessibilityState={{ checked }} aria-checked={checked}
        accessibilityLabel={t('gitWorktree.delete.checkbox')}
        onPress={onToggle}
        hitSlop={4}
        style={({ pressed }) => [styles.delRow, pressed && { opacity: 0.72 }]}
      >
        <Ionicons
          name={checked ? 'checkbox' : 'square-outline'}
          size={19}
          color={checked ? colors.failed : colors.textMuted}
        />
        <Text style={[styles.delLabel, { color: colors.text }]}>
          {t('gitWorktree.delete.checkbox')}
        </Text>
      </Pressable>
      <Text style={[styles.delHint, { color: colors.textMuted }]}>
        {t('gitWorktree.delete.hint')}
      </Text>
    </View>
  );
}

export default NodeWorktreeCard;

const makeStyles = () => StyleSheet.create({
  card: {
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.xs,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  title: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  branchPill: {
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    maxWidth: '62%',
    flexShrink: 1,
  },
  branchText: {
    fontSize: typeScale.caption,
    fontWeight: weight.medium,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingTop: 2,
  },
  metaLabel: {
    fontSize: typeScale.caption,
    minWidth: 56,
  },
  metaValue: {
    flex: 1,
    fontSize: typeScale.caption,
    lineHeight: 16,
  },
  delBox: {
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.xs,
  },
  delRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  delLabel: {
    flex: 1,
    fontSize: typeScale.small,
    fontWeight: weight.medium,
    lineHeight: 19,
  },
  delHint: {
    fontSize: typeScale.caption,
    lineHeight: 16,
    paddingLeft: 27,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
