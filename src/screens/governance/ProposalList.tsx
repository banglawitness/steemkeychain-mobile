import {useEffect, useMemo, useRef, useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import {StackNavigationProp} from '@react-navigation/stack';
import {ActivityIndicator, Animated, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import Svg, {Circle, Path} from 'react-native-svg';
import {useVault} from '../../auth/VaultContext';
import AccountAvatar from '../../components/AccountAvatar';
import {RootStackParamList} from '../../navigation/RootNavigator';
import {executeRequest, failureMessage} from '../../browser/requests';
import ConfirmSheet from '../../components/ConfirmSheet';
import {ProposalRow, loadGovernanceAccount, loadProposals} from '../../steem/governance';
import {Palette, useColors, useThemedStyles} from '../../theme';

const STATUS: Record<ProposalRow['status'], string> = {
  funded: 'Funded',
  partial: 'Partial',
  pending: 'Not funded',
  return: 'Return',
};

export default function ProposalList() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
  const {accounts, activeName, importAccounts} = useVault();
  const account = accounts.find(item => item.name === activeName);
  const [rows, setRows] = useState<ProposalRow[]>([]);
  const [proxy, setProxy] = useState('');
  const [query, setQuery] = useState('');
  const [votedOnly, setVotedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<ProposalRow | null>(null);
  const [detail, setDetail] = useState<ProposalRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [track, setTrack] = useState(0);
  const searchWidth = useRef(new Animated.Value(32)).current;
  const searchRef = useRef<TextInput>(null);

  const load = async () => {
    if (!activeName) return;
    setLoading(true);
    setError('');
    try {
      const mine = await loadGovernanceAccount(activeName);
      const voter = mine.proxy || activeName;
      setProxy(mine.proxy);
      setRows(await loadProposals(voter));
    } catch (cause) {
      setError(failureMessage(cause));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeName]);

  const visible = useMemo(() => rows.filter(row => {
    if (votedOnly && !row.voted) return false;
    const needle = query.trim().toLowerCase();
    return !needle || `${row.subject} ${row.creator}`.toLowerCase().includes(needle);
  }), [rows, votedOnly, query]);

  const submit = async () => {
    if (!account || !pending) return;
    setBusy(true);
    setError('');
    try {
      const approve = !pending.voted;
      await executeRequest({
        type: 'updateProposalVote',
        username: account.name,
        proposal_ids: [pending.id],
        approve,
      }, account, importAccounts);
      setRows(current => current.map(row => row.id === pending.id ? {...row, voted: approve} : row));
      setPending(null);
    } catch (cause) {
      setError(failureMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const toggleSearch = () => {
    if (!searchOpen) {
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

  const ask = (row: ProposalRow) => {
    if (proxy) {
      setError(`Proposal votes follow @${proxy}. Clear the proxy before voting.`);
      return;
    }
    if (!account?.keys.active) {
      setError('This account has no active key.');
      return;
    }
    setError('');
    setPending(row);
  };

  return (
    <View style={styles.screen}>
      {loading ? <ActivityIndicator color={colors.accent} style={styles.loader} /> : (
        <>
        <View style={styles.head}>
          {proxy ? <Text style={styles.note}>Following @{proxy}. Clear the proxy to vote yourself.</Text> : null}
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
                  placeholder="Find a proposal"
                  placeholderTextColor={colors.muted}
                />
              </Animated.View>
            ) : (
              <>
                <Pressable style={styles.searchBtn} onPress={toggleSearch} accessibilityLabel="Find a proposal">
                  <Svg width={15} height={15} viewBox="0 0 24 24">
                    <Circle cx="11" cy="11" r="6.5" stroke={colors.text} strokeWidth={1.8} fill="none" />
                    <Path d="M16 16l5 5" stroke={colors.text} strokeWidth={1.8} strokeLinecap="round" />
                  </Svg>
                </Pressable>
                <Pressable style={[styles.filter, votedOnly && styles.filterOn]} onPress={() => setVotedOnly(value => !value)}>
                  <Text style={[styles.filterText, votedOnly && {color: colors.accentDeep}]}>Voted</Text>
                </Pressable>
              </>
            )}
          </View>
          {error && !pending ? <Text style={styles.error}>{error}</Text> : null}
        </View>
        <FlatList
          style={styles.fill}
          data={visible}
          keyExtractor={item => String(item.id)}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          renderItem={({item}) => {
            const post = item.permlink ? `https://steemit.com/@${item.creator}/${item.permlink}` : '';
            return (
              <Pressable style={[styles.row, {backgroundColor: item.status === 'funded' || item.voted ? colors.accentWash : colors.card}]} onPress={() => setDetail(item)}>
                <AccountAvatar name={item.creator} size={40} />
                <View style={styles.copy}>
                  <Text style={styles.subject} numberOfLines={2}>{item.subject}</Text>
                  <Text style={[styles.meta, styles.metaFirst]}>@{item.creator} · {item.dailyPay}/day</Text>
                  <View style={styles.metaRow}>
                    <Text style={styles.meta}>{STATUS[item.status]} · {item.votes} SP</Text>
                    {post ? (
                      <Pressable onPress={() => navigation.navigate('Home', {tab: 'Browser', url: post})} hitSlop={6}>
                        <Text style={styles.link}>Link</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
                <Pressable onPress={() => ask(item)} hitSlop={8}>
                  <Text style={[styles.voteText, item.voted && {color: colors.accentDeep}]}>{item.voted ? 'Voted' : 'Vote'}</Text>
                </Pressable>
              </Pressable>
            );
          }}
          ListEmptyComponent={<Text style={styles.note}>No proposals match.</Text>}
        />
        </>
      )}
      <Modal visible={detail != null} transparent animationType="fade" onRequestClose={() => setDetail(null)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDetail(null)} />
          {detail ? (
            <View style={styles.popup}>
              <Text style={styles.popupTitle}>{detail.subject}</Text>
              <Text style={styles.popupTime}>{STATUS[detail.status]}</Text>
              <ScrollView style={styles.popupScroll} contentContainerStyle={styles.popupList}>
                {proposalFacts(detail).map(field => (
                  <View key={field.label} style={styles.field}>
                    <Text style={styles.fieldLabel}>{field.label}</Text>
                    {field.label === 'Post' ? (
                      <Pressable onPress={() => { setDetail(null); navigation.navigate('Home', {tab: 'Browser', url: field.value}); }}>
                        <Text style={[styles.fieldValue, styles.link]}>Open</Text>
                      </Pressable>
                    ) : (
                      <Text style={styles.fieldValue}>{field.value}</Text>
                    )}
                  </View>
                ))}
              </ScrollView>
              <Pressable
                style={styles.detailVote}
                onPress={() => {
                  const row = detail;
                  setDetail(null);
                  ask(row);
                }}>
                <Text style={styles.detailVoteText}>{detail.voted ? 'Remove vote' : 'Vote'}</Text>
              </Pressable>
              <Pressable style={styles.close} onPress={() => setDetail(null)}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>
      {pending ? (
        <ConfirmSheet
          title={pending.voted ? 'Remove proposal vote' : 'Vote proposal'}
          lines={[`Account @${activeName}`, `#${pending.id} ${pending.subject}`]}
          busy={busy}
          error={error}
          onCancel={() => { setPending(null); setError(''); }}
          onConfirm={submit}
        />
      ) : null}
    </View>
  );
}

function proposalFacts(item: ProposalRow) {
  const post = item.permlink ? `https://steemit.com/@${item.creator}/${item.permlink}` : '';
  return [
    {label: 'Number', value: String(item.id)},
    {label: 'Your vote', value: item.voted ? 'Voted' : 'Not voted'},
    {label: 'Status', value: STATUS[item.status]},
    {label: 'Creator', value: `@${item.creator}`},
    {label: 'Receiver', value: item.receiver ? `@${item.receiver}` : ''},
    {label: 'Daily pay', value: item.dailyPay},
    {label: 'Support', value: item.votes ? `${item.votes} SP` : ''},
    {label: 'Starts', value: item.start},
    {label: 'Ends', value: item.end},
    {label: 'Post', value: post},
  ].filter(field => field.value);
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: {flex: 1},
    fill: {flex: 1},
    loader: {marginTop: 16},
    list: {paddingBottom: 28},
    head: {paddingTop: 2, paddingBottom: 6},
    note: {color: c.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 4},
    toolbar: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4},
    searchBtn: {width: 32, height: 32, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: c.background === '#eef4f3' ? '#c5d9d6' : '#2c4a47', backgroundColor: c.card, alignItems: 'center', justifyContent: 'center'},
    searchBox: {flexDirection: 'row', alignItems: 'center', height: 32, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: c.background === '#eef4f3' ? '#c5d9d6' : '#2c4a47', backgroundColor: c.card},
    searchIcon: {width: 32, height: 32, alignItems: 'center', justifyContent: 'center'},
    input: {flex: 1, color: c.text, fontSize: 15, height: 32, paddingRight: 12, paddingVertical: 0},
    filter: {flex: 1, height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: c.card, borderRadius: 8},
    filterOn: {backgroundColor: c.accentSoft},
    filterText: {color: c.muted, fontWeight: '700', fontSize: 13},
    error: {color: c.danger, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 8},
    row: {flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 8},
    copy: {flex: 1},
    subject: {color: c.text, fontSize: 15, fontWeight: '700', lineHeight: 20},
    metaRow: {flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2},
    meta: {color: c.muted, fontSize: 12, lineHeight: 16},
    metaFirst: {marginTop: 2},
    link: {color: c.accentDeep, fontWeight: '800', fontSize: 12},
    voteText: {color: c.muted, fontSize: 12, fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase'},
    backdrop: {flex: 1, backgroundColor: 'rgba(5,8,14,0.72)', justifyContent: 'center', padding: 20},
    popup: {backgroundColor: c.card, borderRadius: 8, padding: 16, maxHeight: '80%'},
    popupTitle: {color: c.text, fontSize: 18, fontWeight: '800'},
    popupTime: {color: c.muted, fontSize: 13, marginTop: 4, marginBottom: 12},
    popupScroll: {flexGrow: 0},
    popupList: {paddingBottom: 8},
    field: {paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line},
    fieldLabel: {color: c.muted, fontSize: 12, fontWeight: '700', marginBottom: 2},
    fieldValue: {color: c.text, fontSize: 14, lineHeight: 20},
    detailVote: {marginTop: 12, alignItems: 'center', paddingVertical: 10},
    detailVoteText: {color: c.accentDeep, fontWeight: '800', fontSize: 15},
    close: {backgroundColor: c.accent, borderRadius: 8, paddingVertical: 12, alignItems: 'center'},
    closeText: {color: c.onAccent, fontWeight: '800'},
  });
}
