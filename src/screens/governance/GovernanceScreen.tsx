import {useEffect, useLayoutEffect, useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import {HeaderBackButton} from '@react-navigation/elements';
import {BackHandler, Pressable, StyleSheet, Text, View} from 'react-native';
import {useVault} from '../../auth/VaultContext';
import {Palette, useColors, useThemedStyles} from '../../theme';
import ProposalList from './ProposalList';
import ProxyForm from './ProxyForm';
import WitnessList from './WitnessList';

type Page = 'witnesses' | 'proxy' | 'proposals';

const PAGES: {id: Page; label: string; note: string}[] = [
  {id: 'witnesses', label: 'Witness', note: 'Vote for block producers.'},
  {id: 'proxy', label: 'Proxy', note: 'Let one account vote for you.'},
  {id: 'proposals', label: 'Proposal', note: 'Support Steem DAO projects.'},
];

export default function GovernanceScreen() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const navigation = useNavigation();
  const {activeName} = useVault();
  const [page, setPage] = useState<Page | null>(null);
  const current = PAGES.find(item => item.id === page);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: current?.label || 'Governance',
      headerLeft: () => (
        <HeaderBackButton
          tintColor={colors.text}
          onPress={() => (page ? setPage(null) : navigation.goBack())}
        />
      ),
    });
  }, [navigation, page, colors.text, current?.label]);

  useEffect(() => {
    if (!page) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPage(null);
      return true;
    });
    return () => sub.remove();
  }, [page]);

  if (!activeName) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>No account selected</Text>
        <Text style={styles.note}>Open the wallet and choose an account before voting.</Text>
      </View>
    );
  }

  if (page === 'witnesses') return <WitnessList />;
  if (page === 'proxy') return <ProxyForm />;
  if (page === 'proposals') return <ProposalList />;

  return (
    <View style={styles.screen}>
      <View style={styles.card}>
        {PAGES.map((item, index) => (
          <Pressable key={item.id} style={[styles.line, index > 0 && styles.lineTop]} onPress={() => setPage(item.id)}>
            <View style={styles.copy}>
              <Text style={styles.lineTitle}>{item.label}</Text>
              <Text style={styles.lineNote}>{item.note}</Text>
            </View>
            <Text style={[styles.caret, {color: colors.muted}]}>›</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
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
    screen: {flex: 1, backgroundColor: c.background, paddingTop: 12},
    empty: {flex: 1, backgroundColor: c.background, paddingHorizontal: 16, paddingTop: 18},
    emptyTitle: {color: c.text, fontSize: 15, fontWeight: '700', marginBottom: 6},
    note: {color: c.muted, fontSize: 14, lineHeight: 20},
    card: {marginHorizontal: 16, backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, ...lift(c)},
    line: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14},
    lineTop: {borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: line},
    copy: {flex: 1},
    lineTitle: {color: c.text, fontSize: 16, fontWeight: '700'},
    lineNote: {color: c.muted, fontSize: 13, lineHeight: 18, marginTop: 2},
    caret: {fontSize: 22, fontWeight: '400'},
  });
}
