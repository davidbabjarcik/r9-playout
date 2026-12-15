import { useState } from 'react';
import { useStore } from '../net/store';
import { Players } from './Players';
import { Playlist } from './Playlist';
import { ClockBox, ItemDetail, JinglePanel, SearchPanel } from './Side';

export function OnAir() {
  const items = useStore((s) => s.items);
  const [selected, setSelected] = useState<number | null>(null);
  const [tab, setTab] = useState<'detail' | 'search'>('search');
  const item = items.find((x) => x.id === selected) ?? null;
  return (
    <div className="onair-view">
      <Players />
      <Playlist selectedId={selected} onSelect={(id) => { setSelected(id); if (id) setTab('detail'); }} />
      <aside className="side">
        <ClockBox />
        <JinglePanel />
        <div className="sidebody">
          <div className="sidetabs" role="tablist">
            <button className="tab" role="tab" aria-selected={tab === 'detail'} onClick={() => setTab('detail')}>Detail položky</button>
            <button className="tab" role="tab" aria-selected={tab === 'search'} onClick={() => setTab('search')}>Hľadať</button>
          </div>
          <div style={{ minHeight: 0, flex: 1, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
            {tab === 'detail' ? <ItemDetail item={item} /> : <SearchPanel afterItemId={selected} />}
          </div>
        </div>
      </aside>
    </div>
  );
}
