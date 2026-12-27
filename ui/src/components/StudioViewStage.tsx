import React from 'react';
import { motion } from 'motion/react';
import type { EditionThemeId, EditionThemeMeta } from '../data/editionThemes';
import type { ApexSection, DeviceRoute, ToastTone } from '../studio/navigation';
import type {
  ControllerCapabilities,
  GlobalConfig,
  LightingConfig,
  MappingConfig,
  StationOverview,
} from '../types/api';
import { SPRING_SNAPPY } from '../utils/springs';
import { ButtonsStudio } from '../views/ButtonsStudio';
import { DockView } from '../views/DockView';
import { FirmwareView } from '../views/FirmwareView';
import { GeneralSettingsView } from '../views/GeneralSettingsView';
import { GyroView } from '../views/GyroView';
import { LightingView } from '../views/LightingView';
import { LiveInputView } from '../views/LiveInputView';
import { MacrosView } from '../views/MacrosView';
import { ProfilesView } from '../views/ProfilesView';
import { ScreenView } from '../views/ScreenView';
import { SticksView } from '../views/SticksView';
import { TriggersView } from '../views/TriggersView';
import { XHapticsView } from '../views/XHapticsView';

interface StudioViewStageProps {
  device: Exclude<DeviceRoute, 'home'>;
  apexSection: ApexSection;
  activeSubTab: string;
  activeLayer: number;
  overview: StationOverview | null;
  editionTheme: EditionThemeMeta;
  editionOverride: EditionThemeId | null;
  modelOverrideId: number | null;
  capabilities: ControllerCapabilities;
  globalCfg: GlobalConfig;
  mapping: MappingConfig;
  lighting: LightingConfig;
  devMode: boolean;
  onChangeLayer: (layer: number) => void;
  onChangeGlobal: (next: GlobalConfig) => void;
  onCommitGlobal: (next: GlobalConfig) => Promise<void>;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  onChangeLighting: (next: LightingConfig) => void;
  onCommitLighting: (next: LightingConfig) => Promise<void>;
  onSwitchSlot: (slot: number) => Promise<void>;
  onRefresh: () => Promise<void>;
  onToast: (message: string, tone?: ToastTone, id?: string) => void;
  onUpdatesCountChange: (count: number) => void;
  onOpenCompanionSetup: (reason?: string) => void;
}

export const StudioViewStage: React.FC<StudioViewStageProps> = (props) => {
  const {
    device,
    apexSection,
    activeSubTab,
    activeLayer,
    overview,
    editionTheme,
    editionOverride,
    modelOverrideId,
    capabilities,
    globalCfg,
    mapping,
    lighting,
    devMode,
    onChangeLayer,
    onChangeGlobal,
    onCommitGlobal,
    onChangeMapping,
    onCommitMapping,
    onChangeLighting,
    onCommitLighting,
    onSwitchSlot,
    onRefresh,
    onToast,
    onUpdatesCountChange,
    onOpenCompanionSetup,
  } = props;

  const controller = overview?.controller ?? null;
  const activeSlot = controller?.slotStatus.activeSlot ?? 0;

  if (device === 'dock') {
    return (
      <motion.div
        key="dock-view"
        className="studio-content"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={SPRING_SNAPPY}
      >
        <DockView
          overview={overview}
          accentHex={editionTheme.accentHex}
          onToast={onToast}
          onRefresh={onRefresh}
          onOpenCompanionSetup={onOpenCompanionSetup}
        />
      </motion.div>
    );
  }

  if (apexSection === 'buttons') {
    return (
      <motion.div
        key="buttons-studio"
        className="studio-full-bleed"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={SPRING_SNAPPY}
      >
        <ButtonsStudio
          controller={controller}
          editionOverride={editionOverride}
          modelOverrideId={modelOverrideId}
          capabilities={capabilities}
          mapping={mapping}
          activeLayer={activeLayer}
          onChangeLayer={onChangeLayer}
          onChangeMapping={onChangeMapping}
          onCommitMapping={onCommitMapping}
          onToast={onToast}
          devMode={devMode}
        />
      </motion.div>
    );
  }

  const renderApexPanel = (): React.ReactNode => {
    switch (`${apexSection}:${activeSubTab}`) {
      case 'controls:sticks':
        return (
          <SticksView
            mapping={mapping}
            onChangeMapping={onChangeMapping}
            onCommitMapping={onCommitMapping}
            proMode={devMode}
          />
        );
      case 'controls:triggers':
        return (
          <TriggersView
            mapping={mapping}
            capabilities={capabilities}
            onChangeMapping={onChangeMapping}
            onCommitMapping={onCommitMapping}
            onToast={onToast}
            proMode={devMode}
          />
        );
      case 'controls:gyro':
        return (
          <GyroView
            mapping={mapping}
            onChangeMapping={onChangeMapping}
            onCommitMapping={onCommitMapping}
            proMode={devMode}
          />
        );
      case 'haptics:lighting':
        return (
          <LightingView
            lighting={lighting}
            mapping={mapping}
            capabilities={capabilities}
            onChangeLighting={onChangeLighting}
            onCommitLighting={onCommitLighting}
            onChangeMapping={onChangeMapping}
            onCommitMapping={onCommitMapping}
            onToast={onToast}
          />
        );
      case 'haptics:xhaptics':
        return (
          <XHapticsView
            overview={overview}
            onToast={onToast}
            onOpenCompanionSetup={onOpenCompanionSetup}
          />
        );
      case 'profiles:slots':
        return (
          <ProfilesView
            overview={overview}
            activeSlot={activeSlot}
            onSwitchSlot={onSwitchSlot}
            onRefreshAll={onRefresh}
            onToast={onToast}
          />
        );
      case 'profiles:macros':
        return (
          <MacrosView
            overview={overview}
            mapping={mapping}
            activeLayer={activeLayer}
            onChangeLayer={onChangeLayer}
            onChangeMapping={onChangeMapping}
            onCommitMapping={onCommitMapping}
            onToast={onToast}
            onOpenCompanionSetup={onOpenCompanionSetup}
          />
        );
      case 'settings:general':
        return (
          <GeneralSettingsView
            overview={overview}
            globalCfg={globalCfg}
            onChangeGlobal={onChangeGlobal}
            onCommitGlobal={onCommitGlobal}
            onRefresh={onRefresh}
            onToast={onToast}
            devMode={devMode}
          />
        );
      case 'settings:tester':
        return (
          <LiveInputView
            overview={overview}
            onToast={onToast}
            proMode={devMode}
            onOpenCompanionSetup={onOpenCompanionSetup}
          />
        );
      case 'settings:firmware':
        return (
          <FirmwareView
            overview={overview}
            capabilities={capabilities}
            onToast={onToast}
            onRefresh={onRefresh}
            onUpdatesCountChange={onUpdatesCountChange}
            onOpenCompanionSetup={onOpenCompanionSetup}
          />
        );
      default:
        return apexSection === 'lcd' ? (
          <ScreenView
            overview={overview}
            onToast={onToast}
            onRefresh={onRefresh}
            onOpenCompanionSetup={onOpenCompanionSetup}
          />
        ) : null;
    }
  };

  return (
    <motion.div
      key={`${device}-${apexSection}-${activeSubTab}`}
      className="studio-content"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={SPRING_SNAPPY}
    >
      {renderApexPanel()}
    </motion.div>
  );
};
