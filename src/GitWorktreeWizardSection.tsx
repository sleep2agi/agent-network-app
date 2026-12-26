/**
 * #6141 (Parent #6136 PR 3) — Create-node wizard optional Git Worktree isolation
 * toggle & collapsible form section (neutral Apple-minimalist, bilingual).
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-git-worktree';
import {
  gitWorktreeErrorI18nKey,
  type GitWorktreeFormState,
  type WorktreeFormValidation,
} from './git-worktree';

export default function GitWorktreeWizardSection({
  value,
  validation,
  onChange,
}: {
  value: GitWorktreeFormState;
  validation: WorktreeFormValidation;
  onChange: (next: GitWorktreeFormState) => void;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const toggleEnabled = () => {
    const nextEnabled = !value.enabled;
    onChange({ ...value, enabled: nextEnabled });
    if (!nextEnabled) setAdvancedOpen(false);
  };

  return (
    <View style={styles.wrap} testID="create-git-worktree-section">
      <Pressable
        testID="create-git-worktree-toggle"
        accessibilityRole="switch"
        accessibilityState={{ checked: value.enabled }} aria-checked={value.enabled}
        accessibilityLabel={t('gitWorktree.wizard.title')}
        onPress={toggleEnabled}
        style={({ pressed }) => [styles.toggleRow, pressed && { opacity: 0.72 }]}
      >
        <View style={styles.toggleLeft}>
          <Ionicons
            name="git-branch-outline"
            size={16}
            color={value.enabled ? colors.accent : colors.textMuted}
          />
          <View style={styles.toggleCopy}>
            <Text style={[styles.toggleTitle, { color: colors.text }]} numberOfLines={2}>
              {t('gitWorktree.wizard.title')}
            </Text>
            <Text style={[styles.toggleSub, { color: colors.textMuted }]} numberOfLines={2}>
              {t('gitWorktree.wizard.subtitle')}
            </Text>
          </View>
        </View>
        <View
          style={[
            styles.pill,
            {
              backgroundColor: value.enabled ? colors.accent : colors.subtleFill,
              borderColor: value.enabled ? colors.accent : colors.border,
            },
          ]}
        >
          <Text
            style={[
              styles.pillText,
              { color: value.enabled ? colors.onAccent : colors.textSecondary },
            ]}
          >
            {t(value.enabled ? 'gitWorktree.wizard.on' : 'gitWorktree.wizard.off')}
          </Text>
        </View>
      </Pressable>

      {value.enabled ? (
        <View style={styles.fieldsWrap} testID="create-git-worktree-fields">
          {validation.workdir ? (
            <Text testID="create-git-worktree-workdir-error" style={[styles.errText, { color: colors.failed }]}>
              {t(gitWorktreeErrorI18nKey(validation.workdir))}
            </Text>
          ) : null}

          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('gitWorktree.wizard.branchLabel')}
            </Text>
            <TextInput
              testID="create-git-worktree-branch-input"
              value={value.branch}
              onChangeText={branch => onChange({ ...value, branch })}
              placeholder={t('gitWorktree.wizard.branchPlaceholder')}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  color: colors.text,
                  backgroundColor: colors.subtleFill,
                  borderColor: validation.branch ? colors.failed : colors.border,
                },
              ]}
            />
            {validation.branch ? (
              <Text testID="create-git-worktree-branch-error" style={[styles.errText, { color: colors.failed }]}>
                {t(gitWorktreeErrorI18nKey(validation.branch))}
              </Text>
            ) : null}
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('gitWorktree.wizard.baseLabel')}
            </Text>
            <TextInput
              testID="create-git-worktree-base-input"
              value={value.baseBranch}
              onChangeText={baseBranch => onChange({ ...value, baseBranch })}
              placeholder={t('gitWorktree.wizard.basePlaceholder')}
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  color: colors.text,
                  backgroundColor: colors.subtleFill,
                  borderColor: validation.baseBranch ? colors.failed : colors.border,
                },
              ]}
            />
            {validation.baseBranch ? (
              <Text testID="create-git-worktree-base-error" style={[styles.errText, { color: colors.failed }]}>
                {t(gitWorktreeErrorI18nKey(validation.baseBranch))}
              </Text>
            ) : null}
          </View>

          <Pressable
            testID="create-git-worktree-advanced-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: advancedOpen }}
            onPress={() => setAdvancedOpen(v => !v)}
            hitSlop={6}
            style={({ pressed }) => [styles.advToggle, pressed && { opacity: 0.7 }]}
          >
            <Ionicons
              name={advancedOpen ? 'chevron-up' : 'chevron-down'}
              size={14}
              color={colors.textMuted}
            />
            <Text style={[styles.advToggleText, { color: colors.textSecondary }]}>
              {t(advancedOpen ? 'gitWorktree.wizard.advancedHide' : 'gitWorktree.wizard.advancedShow')}
            </Text>
          </Pressable>

          {advancedOpen || validation.worktreePath ? (
            <View style={styles.field} testID="create-git-worktree-path-wrap">
              <Text style={[styles.label, { color: colors.textSecondary }]}>
                {t('gitWorktree.wizard.pathLabel')}
              </Text>
              <TextInput
                testID="create-git-worktree-path-input"
                value={value.worktreePath}
                onChangeText={worktreePath => onChange({ ...value, worktreePath })}
                placeholder={t('gitWorktree.wizard.pathPlaceholder')}
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.input,
                  {
                    color: colors.text,
                    backgroundColor: colors.subtleFill,
                    borderColor: validation.worktreePath ? colors.failed : colors.border,
                  },
                ]}
              />
              <Text
                testID="create-git-worktree-path-hint"
                style={[
                  styles.hintText,
                  { color: validation.worktreePath ? colors.failed : colors.textMuted },
                ]}
              >
                {validation.worktreePath
                  ? t(gitWorktreeErrorI18nKey(validation.worktreePath))
                  : t('gitWorktree.wizard.pathHint')}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  wrap: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  toggleLeft: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    flex: 1,
    minWidth: 0,
  },
  toggleCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  toggleTitle: {
    fontSize: typeScale.body,
    fontWeight: weight.medium,
  },
  toggleSub: {
    fontSize: typeScale.caption,
    lineHeight: 16,
  },
  pill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  pillText: {
    fontSize: typeScale.caption,
    fontWeight: weight.strong,
  },
  fieldsWrap: {
    gap: spacing.md,
    paddingTop: spacing.xs,
  },
  field: {
    gap: spacing.xs,
  },
  label: {
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.control,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: typeScale.body,
  },
  advToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  advToggleText: {
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  hintText: {
    fontSize: typeScale.caption,
    lineHeight: 16,
  },
  errText: {
    fontSize: typeScale.caption,
    lineHeight: 16,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
