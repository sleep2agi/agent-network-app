import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { getNativeHtmlPreviewView } from '../modules/anet-html-preview';
import { Text } from './ui-text';
import { colors, onThemeChange } from './theme';

export interface HtmlPreviewViewProps {
  html: string;
  title?: string;
  style?: StyleProp<ViewStyle>;
}

export default function HtmlPreviewView({ html, style }: HtmlPreviewViewProps) {
  const NativeView = getNativeHtmlPreviewView();
  if (!NativeView) {
    return (
      <ScrollView style={[styles.container, style]} contentContainerStyle={styles.fallback} testID="attachment-html-preview-fallback">
        <Text selectable style={styles.mono}>{html}</Text>
      </ScrollView>
    );
  }
  return (
    <View style={[styles.container, style]} testID="attachment-html-preview">
      <NativeView html={html} style={styles.webview} />
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  container: { flex: 1, minHeight: 0, width: '100%', backgroundColor: '#ffffff' },
  webview: { flex: 1, width: '100%', height: '100%' },
  fallback: { padding: 16 },
  mono: { fontFamily: 'monospace', fontSize: 12, lineHeight: 18, color: colors.text },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
