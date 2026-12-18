import { GameCanvas } from './GameCanvas';
import { MissionLog } from './hud/MissionLog';
import { NotificationFeed } from './hud/NotificationFeed';
import { Minimap } from './hud/Minimap';
import { Portraits } from './hud/Portraits';
import { ResourceBar } from './hud/ResourceBar';
import { SidePanel } from './hud/SidePanel';
import { QuestionModal } from './hud/QuestionModal';
import { BuildingPanel } from './hud/BuildingPanel';
import { ThemeSwitch } from './hud/ThemeSwitch';
import { SimulationBanner } from './hud/SimulationBanner';
import { CommandPanel } from './hud/CommandPanel';
import { ZoomControls } from './hud/ZoomControls';
import { ArchitectHall } from './hud/ArchitectHall';
import './hud/hud.css';

export function App() {
  return (
    <div style={{ position: 'fixed', inset: 0, overflow: 'hidden' }}>
      <GameCanvas />
      <ThemeSwitch />
      <SimulationBanner />
      <ResourceBar />
      <MissionLog />
      <NotificationFeed />
      <SidePanel />
      <CommandPanel />
      <QuestionModal />
      <BuildingPanel />
      <ArchitectHall />
      <Portraits />
      <ZoomControls />
      <Minimap />
    </div>
  );
}
