/** Colors, buttons and panel styles shared by the screens. */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

export const COLORS = {
  background: '#000',
  text: '#fff',
  dim: 'rgba(255,255,255,0.6)',
  good: '#4ade80',
  warn: '#fbbf24',
  bad: '#f87171',
  rest: '#60a5fa',
  button: 'rgba(255,255,255,0.15)',
  record: '#dc2626',
};

export function ToolbarButton({
  label,
  onPress,
  active = false,
  disabled = false,
  color,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  disabled?: boolean;
  color?: string;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled, selected: active }}
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [
        styles.button,
        active && styles.buttonActive,
        color != null && { backgroundColor: color },
        (pressed || disabled) && { opacity: disabled ? 0.35 : 0.6 },
      ]}
    >
      <Text style={[styles.buttonText, active && styles.buttonTextActive]}>{label}</Text>
    </Pressable>
  );
}

/**
 * Pick a value from a list with − and + buttons, e.g. a rep goal of
 * "Off, 10, 20, ... 1000". No typing needed.
 */
export function Stepper<T>({
  label,
  value,
  options,
  format,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly T[];
  format: (v: T) => string;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const index = Math.max(0, options.indexOf(value));
  return (
    <View style={[styles.stepper, disabled && { opacity: 0.35 }]}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.stepperControls}>
        <ToolbarButton
          label="−"
          disabled={disabled || index === 0}
          onPress={() => onChange(options[index - 1])}
          accessibilityLabel={`Less ${label}`}
        />
        <Text style={styles.stepperValue}>{format(options[index])}</Text>
        <ToolbarButton
          label="+"
          disabled={disabled || index === options.length - 1}
          onPress={() => onChange(options[index + 1])}
          accessibilityLabel={`More ${label}`}
        />
      </View>
    </View>
  );
}

/**
 * A number you can type (number keypad), with one-tap presets and Off.
 * `value` null means Off. Typed values are kept within 1..`max`.
 */
export function NumberField({
  label,
  value,
  unit,
  presets,
  max,
  onChange,
}: {
  label: string;
  value: number | null;
  unit: string;
  presets: readonly number[];
  max: number;
  onChange: (v: number | null) => void;
}) {
  // What's in the box while typing. Each change is saved right away, so
  // nothing is lost if the panel is closed with the keyboard still open.
  const [draft, setDraft] = useState<string | null>(null);
  const type = (text: string) => {
    setDraft(text);
    const n = parseInt(text.replace(/[^0-9]/g, ''), 10);
    onChange(Number.isFinite(n) && n > 0 ? Math.min(n, max) : null);
  };
  // When typing ends, show the saved value (e.g. "0" becomes Off).
  const done = () => setDraft(null);
  return (
    <View style={styles.stepper}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.choiceRow}>
        <TextInput
          style={styles.numberInput}
          value={draft ?? (value === null ? '' : String(value))}
          placeholder="Off"
          placeholderTextColor={COLORS.dim}
          keyboardType="number-pad"
          returnKeyType="done"
          maxLength={String(max).length}
          selectTextOnFocus
          onChangeText={type}
          onEndEditing={done}
          accessibilityLabel={`${label}, in ${unit}`}
        />
        <Text style={styles.stepperLabel}>{unit}</Text>
      </View>
      <View style={styles.choiceRow}>
        <ToolbarButton label="Off" active={value === null} onPress={() => onChange(null)} />
        {presets.map((p) => (
          <ToolbarButton key={p} label={String(p)} active={value === p} onPress={() => onChange(p)} />
        ))}
      </View>
    </View>
  );
}

/** Two or more choices side by side; the chosen one is highlighted. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <View style={[styles.stepper, disabled && { opacity: 0.35 }]}>
      <Text style={styles.stepperLabel}>{label}</Text>
      <View style={styles.choiceRow}>
        {options.map((o) => (
          <ToolbarButton
            key={o.value}
            label={o.label}
            active={o.value === value}
            disabled={disabled}
            onPress={() => onChange(o.value)}
          />
        ))}
      </View>
    </View>
  );
}

export const panelStyles = StyleSheet.create({
  backdrop: { backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', padding: 32 },
  panel: { backgroundColor: '#1c1c1e', borderRadius: 20, padding: 24, gap: 16, maxHeight: '90%' },
  content: { gap: 16, paddingBottom: 8 },
  title: { color: COLORS.text, fontSize: 26, fontWeight: '700' },
  text: { color: COLORS.dim, fontSize: 18, lineHeight: 26 },
  notice: { color: COLORS.warn, fontSize: 18 },
});

const styles = StyleSheet.create({
  button: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 24,
    backgroundColor: COLORS.button,
    alignItems: 'center',
  },
  buttonActive: { backgroundColor: COLORS.good },
  buttonText: { color: COLORS.text, fontSize: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  buttonTextActive: { color: '#000' },
  stepper: { gap: 8 },
  stepperLabel: { color: COLORS.dim, fontSize: 18 },
  stepperControls: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  stepperValue: { color: COLORS.text, fontSize: 22, fontWeight: '600', minWidth: 160, textAlign: 'center' },
  choiceRow: { flexDirection: 'row', gap: 12, flexWrap: 'wrap', alignItems: 'center' },
  numberInput: {
    color: COLORS.text,
    fontSize: 26,
    fontWeight: '600',
    minWidth: 140,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});
