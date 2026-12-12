// Makes every <Text> and <TextInput placeholder> in the app follow the chosen language,
// so screens do not each need a translation call. Strings come from ./runtime.
import React, { useSyncExternalStore } from 'react';
import { Text, TextInput } from 'react-native';
import { getI18nVersion, subscribeI18n, translate } from './runtime';

function tr(node: React.ReactNode): React.ReactNode {
  if (typeof node === 'string') return translate(node);
  if (Array.isArray(node)) {
    // Mixed children are usually a sentence built from parts; translate pure-text parts only.
    return node.map((n) => (typeof n === 'string' ? translate(n) : n));
  }
  return node;
}

let patched = false;
export function patchTextForTranslation(): void {
  if (patched) return;
  patched = true;
  const T = Text as unknown as { render: (props: Record<string, unknown>, ref: unknown) => unknown };
  const origText = T.render;
  T.render = function patchedText(props: Record<string, unknown>, ref: unknown) {
    useSyncExternalStore(subscribeI18n, getI18nVersion);
    return origText.call(this, { ...props, children: tr(props.children as React.ReactNode) }, ref);
  };
  const I = TextInput as unknown as { render?: (props: Record<string, unknown>, ref: unknown) => unknown };
  if (typeof I.render === 'function') {
    const origInput = I.render;
    I.render = function patchedInput(props: Record<string, unknown>, ref: unknown) {
      useSyncExternalStore(subscribeI18n, getI18nVersion);
      const p = typeof props.placeholder === 'string' ? { ...props, placeholder: translate(props.placeholder) } : props;
      return origInput.call(this, p, ref);
    };
  }
}
