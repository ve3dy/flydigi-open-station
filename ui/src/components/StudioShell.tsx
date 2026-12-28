import React from 'react';
import NumberFlow from '@number-flow/react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowsClockwise,
  Code,
  DownloadSimple,
  FloppyDisk,
  List,
  MagnifyingGlass,
  X,
} from '@phosphor-icons/react';
import clsx from 'clsx';
import { isWebHidOverview } from '../api/client';
import { formatProtocolBadge } from '../data/capabilities';
import type { EditionThemeMeta } from '../data/editionThemes';
import type { ControllerAssetPack, DockAssetPack } from '../data/hardwareAssets';
import {
  getApexNavForCapabilities,
  getSubTabsForCapabilities,
  type ApexSection,
  type DeviceRoute,
} from '../studio/navigation';
import type { ControllerCapabilities, StationOverview } from '../types/api';
import { handleTablistKeyDown } from '../utils/a11y';
import { SPRING_PILL } from '../utils/springs';
import { MatrixGridGlyph, SettingRowGlyph } from './FeatureGlyphs';
import { BatteryMeterGlyph, ConnectionGlyph, DockBaseGlyph } from './HardwareGlyphs';
import { StationLogo } from './StationLogo';

const DEVICE_TARGETS = ['apex6', 'dock'] as const;
const SLOT_INDICES = [0, 1, 2, 3] as const;

interface StudioShellProps {
  device: Exclude<DeviceRoute, 'home'>;
  apexSection: ApexSection;
  activeSubTab: string;
  dirty: boolean;
  busy: boolean;
  devMode: boolean;
  lastCrc: string;
  mobileRailOpen: boolean;
  firmwareUpdateCount: number;
  overview: StationOverview | null;
  ctrlAssets: ControllerAssetPack;
  dockAssets: DockAssetPack;
  editionTheme: EditionThemeMeta;
  capabilities: ControllerCapabilities;
  studioBodyRef: React.RefObject<HTMLDivElement | null>;
  onGoHome: () => void;
  onToggleMobileRail: () => void;
  onSelectApex: (section?: ApexSection, subTab?: string) => void;
  onSelectDock: () => void;
  onSelectApexSection: (section: ApexSection) => void;
  onSelectSubTab: (section: ApexSection, subTab: string) => void;
  onSwitchSlot: (slot: number) => void;
  onOpenCommandPalette: () => void;
  onOpenCompanionSetup: (reason?: string) => void;
  onToggleDevMode: () => void;
  onRefresh: () => void;
  onSaveToFlash: () => void;
  children: React.ReactNode;
}

export const StudioShell: React.FC<StudioShellProps> = ({
  device,
  apexSection,
  activeSubTab,
  dirty,
  busy,
  devMode,
  lastCrc,
  mobileRailOpen,
  firmwareUpdateCount,
  overview,
  ctrlAssets,
  dockAssets,
  editionTheme,
  capabilities,
  studioBodyRef,
  onGoHome,
  onToggleMobileRail,
  onSelectApex,
  onSelectDock,
  onSelectApexSection,
  onSelectSubTab,
  onSwitchSlot,
  onOpenCommandPalette,
  onOpenCompanionSetup,
  onToggleDevMode,
  onRefresh,
  onSaveToFlash,
  children,
}) => {
  const isWebHid = isWebHidOverview(overview);
  const ctrl = overview?.controller ?? null;
  const dock = overview?.dock ?? null;
  const controllerConnected = Boolean(ctrl?.connected);
  const dockConnected = Boolean(dock?.connected);
  const activeSlot = ctrl?.slotStatus.activeSlot ?? 0;
  const batteryPct = ctrl?.batteryPercent ?? null;
  const batteryTitle =
    batteryPct === null
      ? 'Battery level unavailable'
      : ctrl?.chargingStatus === 'charged'
        ? `Battery: ${batteryPct}% (Fully charged)`
        : ctrl?.charging
          ? `Battery: ${batteryPct}% (Charging)`
          : `Battery: ${batteryPct}%`;

  const navItems = getApexNavForCapabilities(capabilities);
  const currentTabs =
    device === 'apex6' ? getSubTabsForCapabilities(apexSection, capabilities) : [];
  const pageTitle =
    device === 'dock'
      ? dockAssets.title
      : navItems.find((n) => n.id === apexSection)?.label ?? 'Buttons';

  const selectDeviceTarget = (targetDev: (typeof DEVICE_TARGETS)[number]) => {
    if (targetDev === 'apex6') onSelectApex(apexSection);
    else onSelectDock();
  };

  return (
    <div className="studio-shell">
      <aside className={clsx('studio-rail', mobileRailOpen && 'open')} aria-label="Device navigation">
        <div className="rail-top-row">
          <button type="button" className="rail-back-btn" onClick={onGoHome}>
            <ArrowLeft size={15} className="icon-directional" aria-hidden="true" />
            <span>All devices</span>
          </button>

          <button
            type="button"
            className="btn btn-sm mobile-menu-btn"
            aria-expanded={mobileRailOpen}
            aria-label="Toggle studio menu"
            onClick={onToggleMobileRail}
          >
            {mobileRailOpen ? <X size={15} aria-hidden="true" /> : <List size={15} aria-hidden="true" />}
          </button>
        </div>

        <div className="rail-collapsible-body">
          <div className="rail-device-head">
            <img
              src={device === 'dock' ? dockAssets.image : ctrlAssets.hero}
              alt={device === 'dock' ? dockAssets.title : ctrlAssets.title}
              className="rail-device-thumb"
              draggable={false}
            />
            <div className="rail-device-title">
              {device === 'dock' ? dockAssets.title : ctrlAssets.title}
            </div>
            {(device === 'dock' ? dockAssets.edition : ctrlAssets.edition) && (
              <div className="rail-device-edition">
                {device === 'dock' ? dockAssets.edition : ctrlAssets.edition}
              </div>
            )}
            <div className="rail-device-sub">
              {device === 'dock' ? (
                dockConnected && dock ? (
                  <>
                    <DockBaseGlyph active size={16} />
                    <span
                      className="rail-battery-readout"
                      title={`Brightness: ${dock.settings.brightness}%`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    >
                      <SettingRowGlyph kind="brightness" size={15} />
                      <span className="mono">
                        <NumberFlow value={dock.settings.brightness} suffix="%" />
                      </span>
                    </span>
                  </>
                ) : (
                  <>
                    <DockBaseGlyph active={false} size={16} />
                    <span className="mono">Offline</span>
                  </>
                )
              ) : controllerConnected && ctrl ? (
                <>
                  <ConnectionGlyph mode={ctrl.connectionMode} connected size={16} />
                  <span className="rail-battery-readout" title={batteryTitle} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <BatteryMeterGlyph percent={batteryPct} charging={ctrl.charging} size={17} />
                    <span className="mono">
                      {batteryPct !== null ? <NumberFlow value={batteryPct} suffix="%" /> : '--'}
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <ConnectionGlyph mode="2.4g" connected={false} size={16} />
                  <span className="mono">Offline</span>
                </>
              )}
            </div>

            <div className="rail-device-switch" role="tablist" aria-label="Switch device">
              {DEVICE_TARGETS.map((targetDev, idx) => {
                const active = device === targetDev;
                const available = targetDev === 'apex6' ? controllerConnected : dockConnected;
                return (
                  <button
                    key={targetDev}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    disabled={!available && !active}
                    title={
                      !available && !active
                        ? targetDev === 'apex6'
                          ? 'Controller not connected'
                          : 'CD2 Charging Dock not connected'
                        : undefined
                    }
                    className={active ? 'active' : ''}
                    onClick={() => selectDeviceTarget(targetDev)}
                    onKeyDown={(e) => handleTablistKeyDown(e, DEVICE_TARGETS, idx, selectDeviceTarget)}
                  >
                    {active && (
                      <motion.span
                        layoutId="rail-device-pill"
                        className="rail-device-pill-bg"
                        transition={SPRING_PILL}
                        aria-hidden="true"
                      />
                    )}
                    <span className="rail-device-switch-label">
                      {targetDev === 'apex6' ? 'Controller' : 'CD2 Dock'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {device === 'apex6' && (
            <div className="rail-slot-block">
              <div className="rail-slot-head">
                <span>Onboard profiles</span>
                <span className="rail-slot-meta mono num">
                  <span>Slot {activeSlot + 1}/4</span>
                  {dirty && <span className="rail-slot-unsaved">Unsaved</span>}
                </span>
              </div>
              <div className="slot-pills" role="tablist" aria-label="Onboard controller slots">
                {SLOT_INDICES.map((slot, idx) => {
                  const active = activeSlot === slot;
                  return (
                    <button
                      key={slot}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      tabIndex={active ? 0 : -1}
                      className={clsx('slot-pill', active && 'active')}
                      onClick={() => onSwitchSlot(slot)}
                      onKeyDown={(e) => handleTablistKeyDown(e, SLOT_INDICES, idx, onSwitchSlot)}
                      disabled={busy}
                      aria-label={`P${slot + 1}, onboard profile slot ${slot + 1}`}
                      title={`Switch to Onboard Slot ${slot + 1}`}
                    >
                      {active && (
                        <motion.span
                          layoutId="slot-pill-active"
                          className="slot-pill-bg"
                          transition={SPRING_PILL}
                          aria-hidden="true"
                        />
                      )}
                      <span className="slot-pill-label">P{slot + 1}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <nav className="studio-nav" aria-label="Device configuration sections">
            {device === 'apex6' ? (
              navItems.map((item) => {
                const active = apexSection === item.id;
                const NavIcon = item.icon;
                const hasUpdateDot = item.id === 'settings' && firmwareUpdateCount > 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={clsx('studio-nav-btn', active && 'active')}
                    aria-current={active ? 'page' : undefined}
                    aria-label={
                      hasUpdateDot
                        ? `${item.label}, ${firmwareUpdateCount} firmware update${firmwareUpdateCount > 1 ? 's' : ''} available`
                        : undefined
                    }
                    onClick={() => onSelectApexSection(item.id)}
                  >
                    <span className="studio-nav-icon" aria-hidden="true">
                      <NavIcon size={18} active={active} />
                    </span>
                    <span>{item.label}</span>
                    {hasUpdateDot && (
                      <span
                        className="nav-notify-dot"
                        title={`${firmwareUpdateCount} firmware update${firmwareUpdateCount > 1 ? 's' : ''} available`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })
            ) : (
              <button type="button" className="studio-nav-btn active" aria-current="page">
                <span className="studio-nav-icon" aria-hidden="true">
                  <MatrixGridGlyph size={18} active />
                </span>
                <span>Matrix &amp; settings</span>
              </button>
            )}
          </nav>

          <div className="rail-footer-stack">
            {isWebHid && (
              <button
                type="button"
                className="rail-companion-cta"
                onClick={() => onOpenCompanionSetup()}
              >
                <span className="rail-companion-cta-lead">
                  <DownloadSimple size={14} weight="bold" aria-hidden="true" />
                  <span>
                    <strong>Get full features</strong>
                    <small>Install local companion</small>
                  </span>
                </span>
                <ArrowRight size={13} aria-hidden="true" className="rail-companion-cta-arrow" />
              </button>
            )}
            <div className="rail-footer">
              <div className="rail-footer-brand">
                <StationLogo size={18} className="brand-svg" />
                <span className="mono">
                  {editionTheme.id === 'standard' ? 'Flydigi Open Station' : editionTheme.label}
                </span>
              </div>
              <span className="mono rail-footer-version">
                {devMode
                  ? `${formatProtocolBadge(capabilities.protocol)} · ${lastCrc}`
                  : isWebHid
                    ? 'WebHID'
                    : overview?.daemonVersion
                      ? `v${overview.daemonVersion}`
                      : ''}
              </span>
            </div>
          </div>
        </div>
      </aside>

      <div className="studio-col">
        <header className="studio-topbar">
          <div className="studio-topbar-left">
            <h1 className="studio-page-title">{pageTitle}</h1>
            {currentTabs.length > 0 && (
              <div className="studio-tabs" role="tablist" aria-label={`${pageTitle} subsections`}>
                {currentTabs.map((t, idx) => {
                  const active = activeSubTab === t.id;
                  const showFwDot =
                    apexSection === 'settings' && t.id === 'firmware' && firmwareUpdateCount > 0;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={
                        showFwDot
                          ? `${t.label}, ${firmwareUpdateCount} update${firmwareUpdateCount > 1 ? 's' : ''} available`
                          : undefined
                      }
                      tabIndex={active ? 0 : -1}
                      className={clsx('studio-tab', active && 'active')}
                      onClick={() => onSelectSubTab(apexSection, t.id)}
                      onKeyDown={(e) =>
                        handleTablistKeyDown(e, currentTabs, idx, (nextTab) =>
                          onSelectSubTab(apexSection, nextTab.id),
                        )
                      }
                    >
                      {active && (
                        <motion.span
                          layoutId={`studio-subtab-${apexSection}`}
                          className="studio-tab-bg"
                          transition={SPRING_PILL}
                          aria-hidden="true"
                        />
                      )}
                      <span className="studio-tab-label">
                        <span>{t.label}</span>
                        {showFwDot && (
                          <span
                            className="tab-notify-dot"
                            title={`${firmwareUpdateCount} firmware update${firmwareUpdateCount > 1 ? 's' : ''} available`}
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="cmdk-trigger"
              onClick={onOpenCommandPalette}
              aria-label="Open command menu"
              title="Command menu (Ctrl+K)"
            >
              <MagnifyingGlass size={15} aria-hidden="true" />
              <kbd className="cmdk-kbd">⌘K</kbd>
            </button>

            <button
              type="button"
              className={clsx('btn btn-icon-pill', devMode && 'btn-primary')}
              aria-pressed={devMode}
              aria-label="Toggle developer mode"
              onClick={onToggleDevMode}
              title="Developer mode (protocol diagnostics and raw controls)"
            >
              <Code size={16} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="btn btn-icon-pill"
              aria-label="Refresh hardware readback"
              onClick={onRefresh}
              disabled={busy}
              title="Refresh hardware readback"
            >
              <ArrowsClockwise size={16} aria-hidden="true" />
            </button>

            {device === 'apex6' && (
              <button
                type="button"
                className={clsx('btn btn-sm btn-icon-start', dirty ? 'btn-accent' : 'btn-primary')}
                onClick={onSaveToFlash}
                disabled={busy || !controllerConnected}
                title="Persist active slot RAM to controller onboard flash"
              >
                <FloppyDisk size={15} weight={dirty ? 'fill' : 'regular'} aria-hidden="true" />
                <span>Save to flash</span>
              </button>
            )}
          </div>
        </header>

        <main id="main-content" className="studio-body" tabIndex={-1} ref={studioBodyRef}>
          {children}
        </main>
      </div>
    </div>
  );
};
