import { createElement } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

export interface HtmlPreviewViewProps {
  html: string;
  title?: string;
  style?: StyleProp<ViewStyle>;
}

export default function HtmlPreviewView({ html, title, style }: HtmlPreviewViewProps) {
  return (
    <View style={[styles.container, style]} testID="attachment-html-preview">
      {createElement('iframe', {
        title: title || 'HTML preview',
        // STRICT SANDBOX: never add allow-same-origin so opaque null origin isolates
        // window.parent, localStorage, cookies and Tauri __TAURI_INTERNALS__.
        sandbox: 'allow-scripts',
        referrerPolicy: 'no-referrer',
        srcDoc: html,
        style: {
          width: '100%',
          height: '100%',
          border: 'none',
          backgroundColor: '#ffffff',
          display: 'block',
        },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, width: '100%', overflow: 'hidden', backgroundColor: '#ffffff' },
});
