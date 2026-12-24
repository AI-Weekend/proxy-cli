/** The same groups as a map: who asks, which model answers, whose account pays. */
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ModelPicker } from '@/features/keyRouting/ModelPicker';
import {
  buildMap,
  connected,
  groupKeys,
  groupProviders,
  groupTitle,
  updateGroup,
  type GroupDraft,
  type MapNode,
} from './logic';
import { providerName, useGroupText } from './text';
import styles from './KeyGroupsPage.module.scss';

const NODE = 72;
const STEP = 92;
const WIDTH = 980;
/** Left edge and width of the three columns. */
const COLUMNS = { group: [0, 245], model: [355, 275], provider: [745, 235] } as const;

export function GroupMap({
  draft,
  known,
  failing,
  keys,
  selected,
  saving,
  onSelect,
  onEdit,
  onChange,
}: {
  draft: GroupDraft;
  known: string[];
  failing: string[];
  keys: string[];
  selected: number | null;
  saving: boolean;
  onSelect: (uid: number) => void;
  onEdit: (uid: number) => void;
  onChange: (draft: GroupDraft) => void;
}) {
  const text = useGroupText();
  const { t } = text;
  const [other, setOther] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const map = useMemo(() => buildMap(draft.groups, known), [draft.groups, known]);

  // A model that an edit removed from the map falls back to the selected group.
  const otherNode = [...map.models, ...map.providers].find((n) => n.id === other);
  const current = otherNode?.id ?? (selected === null ? '' : `group:${selected}`);
  const on = connected(map, current);
  const group = otherNode ? undefined : draft.groups.find((g) => g.uid === selected);

  const rows = Math.max(map.groups.length, map.models.length, map.providers.length, 1);
  const height = rows * STEP - (STEP - NODE);
  const columns = { group: map.groups, model: map.models, provider: map.providers };
  const top = (kind: keyof typeof columns, index: number) => {
    // Shorter columns are spread over the height of the longest one.
    const step = height / columns[kind].length;
    return Math.round(index * step + (step - NODE) / 2);
  };
  const line = (from: MapNode[], a: number, to: MapNode[], b: number) => {
    const left = from[a].kind;
    const right = to[b].kind;
    const x1 = COLUMNS[left][0] + COLUMNS[left][1];
    const x2 = COLUMNS[right][0];
    const y1 = top(left, a) + NODE / 2;
    const y2 = top(right, b) + NODE / 2;
    const bend = (x2 - x1) / 2;
    return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
  };
  const lines = [
    ...map.uses.map(({ from, to }) => ({
      id: `${from}>${to}`,
      on: on.has(from) && on.has(to),
      d: line(
        map.groups,
        map.groups.findIndex((n) => n.id === from),
        map.models,
        map.models.findIndex((n) => n.id === to)
      ),
    })),
    ...map.models.map((m, i) => ({
      id: `${m.id}>`,
      on: on.has(m.id),
      d: line(
        map.models,
        i,
        map.providers,
        map.providers.findIndex((p) => p.provider === m.provider)
      ),
    })),
  ];

  const describe = (node: MapNode): { title: string; sub: string; warn?: boolean } => {
    if (node.kind === 'group') {
      const g = draft.groups.find((x) => x.uid === node.uid)!;
      return {
        title: groupTitle(g),
        sub: t('key_routing.matched_keys', { count: groupKeys(draft.groups, g.uid, keys).length }),
      };
    }
    if (node.kind === 'model') {
      return {
        title:
          node.model || t('key_groups.map_all', { provider: providerName(node.provider) }),
        sub: node.aliases.length
          ? t('key_groups.map_as', { names: node.aliases.join(', ') })
          : t(node.model ? 'key_groups.map_own_name' : 'key_groups.map_open'),
      };
    }
    const missing = !known.includes(node.provider);
    const bad = failing.includes(node.provider);
    return {
      title: providerName(node.provider),
      sub: t(
        missing
          ? 'key_groups.no_account'
          : bad
            ? 'key_groups.account_failing'
            : 'key_groups.account_ready'
      ),
      warn: missing || bad,
    };
  };

  const users = map.groups
    .filter((n) => on.has(n.id))
    .map((n) => describe(n).title)
    .join(', ');

  const renderNode = (node: MapNode, index: number) => {
    const { title, sub, warn } = describe(node);
    const [left, width] = COLUMNS[node.kind];
    const isCurrent = node.id === current;
    return (
      <button
        key={node.id}
        type="button"
        className={`${styles.node} ${isCurrent ? styles.nodeCurrent : on.has(node.id) ? styles.nodeOn : ''}`}
        style={{ left, width, top: top(node.kind, index), height: NODE }}
        aria-pressed={isCurrent}
        title={title}
        onClick={() => {
          if (node.uid === undefined) setOther(node.id);
          else {
            setOther(null);
            onSelect(node.uid);
          }
        }}
      >
        <span className={styles.nodeTitle}>{title}</span>
        <span className={`${styles.nodeSub} ${warn ? styles.nodeWarn : ''}`}>{sub}</span>
      </button>
    );
  };

  return (
    <div className={`card ${styles.mapCard}`}>
      <div className={styles.mapPanel} aria-live="polite">
        <p>
          {group ? (
            <>
              <strong>{group.prefix || '…'}</strong> {text.sentence(group)}{' '}
              {text.limits(draft, group)}
            </>
          ) : otherNode ? (
            t(users ? 'key_groups.map_used_by' : 'key_groups.map_unused', {
              name: describe(otherNode).title,
              groups: users,
            })
          ) : (
            t('key_groups.map_hint')
          )}
        </p>
        {group && (
          <div className={styles.row}>
            {group.access === 'selected' && (
              <Button
                variant="secondary"
                onClick={() => setPicking(true)}
                disabled={saving || groupProviders(group).length === 0}
              >
                {t('key_groups.map_models')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => onEdit(group.uid)}>
              {t('key_groups.edit')}
            </Button>
          </div>
        )}
      </div>
      <div className={styles.mapScroll}>
        <div className={styles.mapHeads} style={{ width: WIDTH }}>
          {(['group', 'model', 'provider'] as const).map((kind) => (
            <h2 key={kind} style={{ left: COLUMNS[kind][0] }}>
              {t(`key_groups.map_${kind}`)}
            </h2>
          ))}
        </div>
        <div className={styles.map} style={{ width: WIDTH, height }}>
          <svg width={WIDTH} height={height} aria-hidden="true">
            {[...lines]
              .sort((a, b) => Number(a.on) - Number(b.on))
              .map((l) => (
                <path key={l.id} d={l.d} className={l.on ? styles.lineOn : styles.line} />
              ))}
          </svg>
          {map.groups.map(renderNode)}
          {map.models.map(renderNode)}
          {map.providers.map(renderNode)}
        </div>
      </div>
      {picking && group && (
        <ModelPicker
          title={t('key_groups.pick_allowed')}
          hint={t('key_routing.allowed_pick_hint')}
          providers={groupProviders(group)}
          targets={(group.allowed ?? []).map((m) => ({ ...m, weight: 1 }))}
          onApply={(targets) =>
            onChange(
              updateGroup(draft, group.uid, (g) => ({
                ...g,
                allowed: targets.map(({ provider, model }) => ({ provider, model })),
              }))
            )
          }
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
