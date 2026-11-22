import {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Animated, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {BlurView} from 'expo-blur';
import Svg, {Circle, Path} from 'react-native-svg';
import {useVault} from '../auth/VaultContext';
import {failureMessage} from '../browser/requests';
import {loadHistory} from '../steem/client';
import {Palette, useColors, useThemedStyles} from '../theme';
import {HistoryRow} from '../types';

type Filter = 'all' | 'in' | 'out';
type Kind = 'all' | 'transfer' | 'vote' | 'power' | 'savings' | 'other';

const FILTERS: {id: Filter; label: string}[] = [
  {id: 'all', label: 'All'},
  {id: 'in', label: 'In'},
  {id: 'out', label: 'Out'},
];

const KINDS: {id: Kind; label: string}[] = [
  {id: 'all', label: 'All types'},
  {id: 'transfer', label: 'Transfer'},
  {id: 'vote', label: 'Vote'},
  {id: 'power', label: 'Power'},
  {id: 'savings', label: 'Savings'},
  {id: 'other', label: 'Other'},
];

export default function HistoryScreen() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const {activeName} = useVault();
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [oldest, setOldest] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [kind, setKind] = useState<Kind>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<HistoryRow | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'kind' | 'filter' | null>(null);
  const [track, setTrack] = useState(0);
  const searchWidth = useRef(new Animated.Value(32)).current;
  const searchRef = useRef<TextInput>(null);
  const kindLabel = KINDS.find(item => item.id === kind)?.label || 'All types';
  const filterLabel = FILTERS.find(item => item.id === filter)?.label || 'All';

  const toggleSearch = () => {
    if (!searchOpen) {
      setOpenMenu(null);
      setSearchOpen(true);
      searchWidth.setValue(32);
      Animated.timing(searchWidth, {toValue: track || 280, duration: 220, useNativeDriver: false}).start(({finished}) => {
        if (finished) searchRef.current?.focus();
      });
      return;
    }
    Animated.timing(searchWidth, {toValue: 32, duration: 180, useNativeDriver: false}).start(({finished}) => {
      if (finished) setSearchOpen(false);
    });
  };

  const load = useCallback(async (from: number, replace: boolean) => {
    if (!activeName) return;
    setLoading(true);
    setError('');
    try {
      const page = await loadHistory(activeName, from, 100);
      setRows(current => replace ? page.rows : [...current, ...page.rows]);
      setOldest(page.oldest);
    } catch (cause) {
      setError(failureMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [activeName]);

  useEffect(() => {
    setRows([]);
    load(-1, true);
  }, [load]);

  const needle = query.trim().toLowerCase();
  const visible = rows.filter(row => {
    if (filter !== 'all' && row.direction !== filter) return false;
    if (!matchesKind(row.type, kind)) return false;
    if (!needle) return true;
    return `${row.type} ${row.text}`.toLowerCase().includes(needle);
  });

  return (
    <View style={styles.screen}>
      <View
        style={styles.toolbar}
        onLayout={event => {
          const next = event.nativeEvent.layout.width - 32;
          if (next > 0) setTrack(next);
        }}>
        {searchOpen ? (
          <Animated.View style={[styles.searchBox, {width: searchWidth}]}>
            <Pressable style={styles.searchIcon} onPress={toggleSearch} accessibilityLabel="Close search">
              <Svg width={15} height={15} viewBox="0 0 24 24">
                <Circle cx="11" cy="11" r="6.5" stroke={colors.text} strokeWidth={1.8} fill="none" />
                <Path d="M16 16l5 5" stroke={colors.text} strokeWidth={1.8} strokeLinecap="round" />
              </Svg>
            </Pressable>
            <TextInput
              ref={searchRef}
              style={styles.input}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              placeholder="Search"
              placeholderTextColor={colors.muted}
            />
          </Animated.View>
        ) : (
          <>
            <Pressable style={styles.searchBtn} onPress={toggleSearch} accessibilityLabel="Search history">
              <Svg width={15} height={15} viewBox="0 0 24 24">
                <Circle cx="11" cy="11" r="6.5" stroke={colors.text} strokeWidth={1.8} fill="none" />
                <Path d="M16 16l5 5" stroke={colors.text} strokeWidth={1.8} strokeLinecap="round" />
              </Svg>
            </Pressable>
            <Menu label={kindLabel} options={KINDS} value={kind} onChange={setKind} align="left" fill open={openMenu === 'kind'} onToggle={next => setOpenMenu(next ? 'kind' : null)} />
            <Menu label={filterLabel} options={FILTERS} value={filter} onChange={setFilter} align="right" fill open={openMenu === 'filter'} onToggle={next => setOpenMenu(next ? 'filter' : null)} />
          </>
        )}
      </View>
    <View style={styles.list}>
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" pointerEvents={openMenu ? 'none' : 'auto'}>
      {!activeName ? <Text style={styles.empty}>Choose an account on the wallet first.</Text> : null}
      {visible.map(row => (
        <Pressable key={`${row.id}-${row.type}`} style={styles.row} onPress={() => setSelected(row)}>
          <View style={styles.body}>
            <View style={styles.head}>
              <Text style={styles.type}>{row.type.split('_').join(' ')}</Text>
              <Text style={[styles.dir, {color: markColor(colors, row.direction)}]}>{row.direction}</Text>
            </View>
            <Text style={styles.text} numberOfLines={2}>{row.text}</Text>
            <Text style={styles.time}>{row.timestamp.replace('T', ' ').slice(0, 16)}</Text>
          </View>
        </Pressable>
      ))}
      {visible.length === 0 && !loading ? <Text style={styles.empty}>No matching history.</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {loading ? <ActivityIndicator color={colors.accent} style={styles.spinner} /> : null}
      {oldest > 0 ? (
        <Pressable style={styles.more} onPress={() => load(oldest - 1, false)} disabled={loading}>
          <Text style={styles.moreText}>Load older</Text>
        </Pressable>
      ) : null}
    </ScrollView>
    {openMenu ? (
      <Pressable style={styles.veil} onPress={() => setOpenMenu(null)}>
        <BlurView intensity={28} tint={colors.background === '#eef4f3' ? 'light' : 'dark'} experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFill} />
      </Pressable>
    ) : null}
    </View>
    <Modal visible={selected != null} transparent animationType="fade" onRequestClose={() => setSelected(null)}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelected(null)} />
        {selected ? (
          <View style={styles.popup}>
            <Text style={styles.popupTitle}>{selected.type.split('_').join(' ')}</Text>
            <Text style={styles.popupTime}>{selected.timestamp.replace('T', ' ')}</Text>
            <ScrollView style={styles.popupScroll} contentContainerStyle={styles.popupList}>
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Direction</Text>
                <Text style={styles.fieldValue}>{selected.direction}</Text>
              </View>
              {selected.fields.map(field => (
                <View key={field.label} style={styles.field}>
                  <Text style={styles.fieldLabel}>{field.label}</Text>
                  <Text style={styles.fieldValue}>{field.value}</Text>
                </View>
              ))}
            </ScrollView>
            <Pressable style={styles.close} onPress={() => setSelected(null)}>
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
    </View>
  );
}

function Menu<T extends string>({
  label,
  options,
  value,
  onChange,
  align,
  fill,
  open,
  onToggle,
}: {
  label: string;
  options: {id: T; label: string}[];
  value: T;
  onChange: (id: T) => void;
  align: 'left' | 'right';
  fill?: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.menuWrap, fill && styles.menuFill]}>
      <Pressable style={[styles.menuBtn, fill && styles.menuBtnFill]} onPress={() => onToggle(!open)}>
        <Text style={styles.menuLabel} numberOfLines={1}>{label}</Text>
        <Text style={styles.caret}>{open ? '▴' : '▾'}</Text>
      </Pressable>
      {open ? (
        <View style={[styles.menu, align === 'right' ? styles.menuRight : styles.menuLeft]}>
          {options.map(item => {
            const on = item.id === value;
            return (
              <Pressable
                key={item.id}
                style={styles.menuItem}
                onPress={() => {
                  onChange(item.id);
                  onToggle(false);
                }}>
                <Text style={[styles.menuItemText, on && {color: colors.accentDeep}]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function markColor(colors: Palette, direction: HistoryRow['direction']) {
  if (direction === 'in') return colors.accentDeep;
  if (direction === 'out') return colors.danger;
  return colors.text;
}

function matchesKind(type: string, kind: Kind) {
  if (kind === 'all') return true;
  if (kind === 'transfer') return type === 'transfer';
  if (kind === 'vote') return type === 'vote' || type === 'comment';
  if (kind === 'power') return type === 'transfer_to_vesting' || type === 'withdraw_vesting' || type === 'delegate_vesting_shares' || type === 'fill_vesting_withdraw';
  if (kind === 'savings') return type.includes('savings') || type === 'convert' || type === 'fill_convert_request';
  const known = ['transfer', 'vote', 'comment', 'transfer_to_vesting', 'withdraw_vesting', 'delegate_vesting_shares', 'fill_vesting_withdraw', 'transfer_to_savings', 'transfer_from_savings', 'cancel_transfer_from_savings', 'fill_transfer_from_savings', 'convert', 'fill_convert_request'];
  return !known.includes(type);
}

function edge(c: Palette) {
  return c.background === '#eef4f3' ? '#c5d9d6' : '#2c4a47';
}

function lift(c: Palette) {
  return {
    shadowColor: c.text,
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: c.background === '#eef4f3' ? 0.05 : 0.16,
    shadowRadius: 2,
    elevation: 1,
  };
}

function makeStyles(c: Palette) {
  const line = edge(c);
  return StyleSheet.create({
    screen: {flex: 1, backgroundColor: c.background},
    content: {paddingBottom: 28},
    input: {
      flex: 1,
      color: c.text,
      fontSize: 15,
      paddingRight: 10,
      paddingVertical: 0,
      height: 32,
    },
    toolbar: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, zIndex: 5},
    list: {flex: 1},
    veil: {...StyleSheet.absoluteFillObject, zIndex: 4},
    searchBtn: {width: 32, height: 32, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', ...lift(c)},
    searchBox: {flexDirection: 'row', alignItems: 'center', height: 32, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: c.card, ...lift(c)},
    searchIcon: {width: 32, height: 32, alignItems: 'center', justifyContent: 'center'},
    menuWrap: {position: 'relative'},
    menuFill: {flex: 1, alignSelf: 'stretch'},
    menuBtn: {flexDirection: 'row', alignItems: 'center', gap: 4, height: 32, paddingHorizontal: 10, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: c.card, ...lift(c)},
    menuBtnFill: {width: '100%', justifyContent: 'space-between'},
    menuLabel: {color: c.text, fontSize: 15, fontWeight: '700', flexShrink: 1},
    caret: {color: c.muted, fontSize: 12},
    menu: {position: 'absolute', top: 36, width: '100%', minWidth: 128, backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, zIndex: 6, ...lift(c)},
    menuLeft: {left: 0},
    menuRight: {right: 0},
    menuItem: {paddingHorizontal: 10, paddingVertical: 8},
    menuItemText: {color: c.text, fontSize: 15, fontWeight: '600'},
    row: {
      marginHorizontal: 16,
      marginBottom: 6,
      borderRadius: 8,
      backgroundColor: c.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: line,
      ...lift(c),
    },
    body: {paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6},
    head: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8},
    type: {flex: 1, color: c.text, fontSize: 16, fontWeight: '800', textTransform: 'capitalize'},
    dir: {fontSize: 10, fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase'},
    text: {color: c.muted, fontSize: 12, lineHeight: 16, marginTop: 6},
    time: {color: c.text, fontSize: 10, fontWeight: '600', marginTop: 4, textAlign: 'right'},
    empty: {color: c.muted, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 18},
    error: {color: c.danger, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 10},
    spinner: {marginVertical: 16},
    more: {alignItems: 'center', paddingVertical: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line},
    moreText: {color: c.accentDeep, fontWeight: '800', fontSize: 14},
    backdrop: {flex: 1, backgroundColor: 'rgba(5,8,14,0.72)', justifyContent: 'center', padding: 20},
    popup: {backgroundColor: c.card, borderRadius: 8, padding: 16, maxHeight: '80%'},
    popupTitle: {color: c.text, fontSize: 18, fontWeight: '800', textTransform: 'capitalize'},
    popupTime: {color: c.muted, fontSize: 13, marginTop: 4, marginBottom: 12},
    popupScroll: {flexGrow: 0},
    popupList: {paddingBottom: 8},
    field: {paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line},
    fieldLabel: {color: c.muted, fontSize: 12, fontWeight: '700', textTransform: 'capitalize', marginBottom: 2},
    fieldValue: {color: c.text, fontSize: 14, lineHeight: 20},
    close: {marginTop: 12, backgroundColor: c.accent, borderRadius: 8, paddingVertical: 12, alignItems: 'center'},
    closeText: {color: c.onAccent, fontWeight: '800'},
  });
}
