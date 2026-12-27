import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { FloppyDisk } from '@phosphor-icons/react';
import { Toaster, toast } from 'sonner';
import {
  api,
  connectViaWebHid,
  isWebHidOverview,
  probeDaemonOnly,
  refreshWebHidHardware,
} from './api/client';
import { webHidStation } from './webhid/station';
import { CommandPalette } from './components/CommandPalette';
import { CompanionNudge } from './components/CompanionPrompt';
import { DaemonConnectModal } from './components/DaemonConnectModal';
import { FlashMemoryGlyph } from './components/HardwareGlyphs';
import { StudioShell } from './components/StudioShell';
import { StudioViewStage } from './components/StudioViewStage';
import { resolveControllerCapabilities } from './data/capabilities';
import {
  EDITION_THEMES,
  resolveEditionTheme,
  type EditionThemeId,
} from './data/editionThemes';
import {
  DEFAULT_GLOBAL,
  DEFAULT_LIGHTING,
  DEFAULT_MAPPING,
} from './data/hardware';
import { resolveControllerAssets, resolveDockAssets } from './data/hardwareAssets';
import {
  DEFAULT_SUB_TABS,
  getApexNavForCapabilities,
  getSubTabsForCapabilities,
  type ApexSection,
  type DeviceRoute,
  type ToastTone,
} from './studio/navigation';
import type {
  DockSettings,
  GlobalConfig,
  LightingConfig,
  MappingConfig,
  StationOverview,
} from './types/api';
import { SPRING_SNAPPY } from './utils/springs';
import { DevicesHome } from './views/DevicesHome';

function toggleDockSettingWithGuard(
  current: DockSettings,
  key: keyof Omit<DockSettings, 'brightness'>,
): DockSettings {
  const nextVal = !current[key];
  const next: DockSettings = { ...current, [key]: nextVal };
  if (key === 'batteryAnimation' && nextVal) {
    next.smartStartStop = false;
    next.lightsOffWithSystem = false;
  } else if ((key === 'smartStartStop' || key === 'lightsOffWithSystem') && nextVal) {
    next.batteryAnimation = false;
  }
  return next;
}

export const App: React.FC = () => {
  const [device, setDevice] = useState<DeviceRoute>('home');
  const [homeStageDevice, setHomeStageDevice] = useState<'apex6' | 'dock'>('apex6');
  const [apexSection, setApexSection] = useState<ApexSection>('buttons');
  const [subTabs, setSubTabs] = useState<Record<string, string>>(DEFAULT_SUB_TABS);
  const [editionOverride, setEditionOverride] = useState<EditionThemeId | null>(null);
  const [modelOverrideId, setModelOverrideId] = useState<number | null>(null);
  const [devMode, setDevMode] = useState<boolean>(false);
  const [activeLayer, setActiveLayer] = useState<number>(0);
  const [mobileRailOpen, setMobileRailOpen] = useState<boolean>(false);
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [connectHelpOpen, setConnectHelpOpen] = useState<boolean>(false);
  const [connectHelpNote, setConnectHelpNote] = useState<string | null>(null);
  const [connectInitialStage, setConnectInitialStage] = useState<'auto' | 'download'>('auto');
  const [connectUpgradeReason, setConnectUpgradeReason] = useState<string | null>(null);
  const [companionNudgeOpen, setCompanionNudgeOpen] = useState<boolean>(false);
  const [companionNudgeDismissed, setCompanionNudgeDismissed] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem('flydigi.companionNudgeDismissed') === '1';
    } catch {
      return false;
    }
  });
  const autoOpenedRef = useRef<boolean>(false);
  const reduceMotion = useReducedMotion();

  const [overview, setOverview] = useState<StationOverview | null>(null);
  const [globalCfg, setGlobalCfg] = useState<GlobalConfig>(DEFAULT_GLOBAL);
  const [mapping, setMapping] = useState<MappingConfig>(DEFAULT_MAPPING);
  const [lighting, setLighting] = useState<LightingConfig>(DEFAULT_LIGHTING);

  const [dirty, setDirty] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(true);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [lastCrc, setLastCrc] = useState<string>('----');
  const [srStatus, setSrStatus] = useState<string>('');
  const [firmwareUpdateCount, setFirmwareUpdateCount] = useState<number>(0);

  const studioBodyRef = useRef<HTMLDivElement | null>(null);
  const hasNavigatedRef = useRef<boolean>(false);
  const fwCheckedKeyRef = useRef<string | null>(null);
  const connectTargetRef = useRef<'apex6' | 'dock' | null>(null);
  const connectingFlowRef = useRef<boolean>(false);
  const initialLoadDoneRef = useRef<boolean>(false);
  const prevConnectedRef = useRef<{ controller: boolean; dock: boolean }>({
    controller: false,
    dock: false,
  });

  const activeThemeDevice: 'apex6' | 'dock' =
    device === 'dock' || (device === 'home' && homeStageDevice === 'dock') ? 'dock' : 'apex6';

  const detectedEdition = useMemo(
    () => resolveEditionTheme(overview?.controller, overview?.dock, activeThemeDevice),
    [overview?.controller, overview?.dock, activeThemeDevice],
  );
  const editionTheme = editionOverride ? EDITION_THEMES[editionOverride] : detectedEdition;
  const capabilities = useMemo(
    () => resolveControllerCapabilities(overview?.controller, modelOverrideId),
    [overview?.controller, modelOverrideId],
  );
  const availableNav = useMemo(() => getApexNavForCapabilities(capabilities), [capabilities]);
  const availableSubTabs = useMemo(
    () => getSubTabsForCapabilities(apexSection, capabilities),
    [apexSection, capabilities],
  );

  // Guard active section/sub-tab whenever controller capabilities change (e.g. non-LCD or non-X-Haptics model).
  useEffect(() => {
    if (!availableNav.some((n) => n.id === apexSection)) {
      setApexSection('buttons');
      return;
    }
    if (availableSubTabs.length > 0 && !availableSubTabs.some((t) => t.id === subTabs[apexSection])) {
      setSubTabs((prev) => ({ ...prev, [apexSection]: availableSubTabs[0].id }));
    }
  }, [availableNav, availableSubTabs, apexSection, subTabs]);

  useEffect(() => {
    if (activeLayer >= capabilities.layerCount) {
      setActiveLayer(0);
    }
  }, [activeLayer, capabilities.layerCount]);

  useEffect(() => {
    document.documentElement.dataset.edition = editionTheme.id;
    delete document.documentElement.dataset.theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', editionTheme.themeColor);
  }, [editionTheme]);

  const activeSubTab = subTabs[apexSection] ?? '';

  useEffect(() => {
    if (studioBodyRef.current) studioBodyRef.current.scrollTop = 0;
    const sectionLabel =
      device === 'home'
        ? null
        : device === 'dock'
          ? 'CD2 Charging Dock'
          : availableNav.find((n) => n.id === apexSection)?.label ?? 'Buttons';
    const subLabel =
      device === 'apex6'
        ? availableSubTabs.find((t) => t.id === activeSubTab)?.label
        : undefined;
    document.title = sectionLabel
      ? `${subLabel ? `${subLabel} · ` : ''}${sectionLabel} - Flydigi Open Station`
      : 'Flydigi Open Station';

    if (hasNavigatedRef.current) {
      if (!document.activeElement?.closest('[role="tablist"]')) {
        document.getElementById('main-content')?.focus({ preventScroll: true });
      }
    } else {
      hasNavigatedRef.current = true;
    }
  }, [device, apexSection, activeSubTab]);

  const pushToast = useCallback((message: string, tone: ToastTone = 'info', id?: string) => {
    setSrStatus(message);
    const toastId = id ?? `${tone}:${message}`;
    if (tone === 'ok') toast.success(message, { id: toastId });
    else if (tone === 'warn') toast.warning(message, { id: toastId });
    else if (tone === 'err') toast.error(message, { id: toastId });
    else toast.info(message, { id: toastId });
  }, []);

  const runBusy = useCallback(
    async (task: () => Promise<void>) => {
      setBusy(true);
      try {
        await task();
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), 'err');
      } finally {
        setBusy(false);
      }
    },
    [pushToast],
  );

  const formatDockToastName = (variantName?: string | null): string => {
    if (!variantName) return 'CD2 Charging Dock';
    return /^cd2\b/i.test(variantName) ? variantName : `CD2 Charging Dock (${variantName})`;
  };

  const applyOverview = useCallback(async (ov: StationOverview) => {
    prevConnectedRef.current = {
      controller: Boolean(ov.controller?.connected),
      dock: Boolean(ov.dock?.connected),
    };
    setOverview(ov);
    if (ov.controller?.crc16?.mapping) {
      setLastCrc(ov.controller.crc16.mapping);
    }
    if (ov.controller?.connected) {
      const [gRes, mRes, lRes] = await Promise.allSettled([
        api.getGlobal(),
        api.getMapping(),
        api.getLighting(),
      ]);
      if (gRes.status === 'fulfilled') setGlobalCfg(gRes.value.config);
      if (mRes.status === 'fulfilled') {
        setMapping(mRes.value.mapping);
        setLastCrc(mRes.value.crc16);
      }
      if (lRes.status === 'fulfilled') setLighting(lRes.value.lighting);
    }
    setDirty(false);
  }, []);

  const loadAll = useCallback(
    async (refreshHardware = false) => {
      setBusy(true);
      try {
        const ov = refreshHardware ? await api.refresh() : await api.overview();
        await applyOverview(ov);
        if (refreshHardware) {
          const hasAny = Boolean(ov.controller?.connected || ov.dock?.connected);
          pushToast(
            hasAny ? 'Hardware state refreshed' : 'No Flydigi hardware detected',
            hasAny ? 'ok' : 'info',
            'hardware-scan',
          );
        }
      } catch {
        setOverview(null);
        if (refreshHardware) {
          pushToast('No Flydigi hardware or local companion connected.', 'info', 'hardware-scan');
        }
        if (!autoOpenedRef.current) {
          autoOpenedRef.current = true;
          let dismissed = false;
          try {
            dismissed = window.sessionStorage.getItem('flydigi.wizardDismissed') === '1';
          } catch {
            dismissed = false;
          }
          if (!dismissed) {
            setConnectHelpOpen(true);
          }
        }
      } finally {
        initialLoadDoneRef.current = true;
        setBusy(false);
      }
    },
    [applyOverview, pushToast],
  );

  const finalizeConnectedOverview = useCallback(
    async (
      ov: StationOverview,
      viaLabel?: string,
      target?: 'apex6' | 'dock' | null,
    ): Promise<boolean> => {
      await applyOverview(ov);
      const suffix = viaLabel ? ` via ${viaLabel}` : '';
      if (target === 'apex6') {
        if (!ov.controller?.connected) return false;
        setHomeStageDevice('apex6');
        setConnectHelpOpen(false);
        connectTargetRef.current = null;
        pushToast(`Connected ${ov.controller.modelName}${suffix}`, 'ok', 'hardware-connect');
        return true;
      }
      if (target === 'dock') {
        if (!ov.dock?.connected) return false;
        setHomeStageDevice('dock');
        setConnectHelpOpen(false);
        connectTargetRef.current = null;
        pushToast(
          `Connected ${formatDockToastName(ov.dock.variantName)}${suffix}`,
          'ok',
          'hardware-connect',
        );
        return true;
      }
      if (ov.controller?.connected) {
        setHomeStageDevice('apex6');
        setConnectHelpOpen(false);
        connectTargetRef.current = null;
        pushToast(`Connected ${ov.controller.modelName}${suffix}`, 'ok', 'hardware-connect');
        return true;
      }
      if (ov.dock?.connected) {
        setHomeStageDevice('dock');
        setConnectHelpOpen(false);
        connectTargetRef.current = null;
        pushToast(
          `Connected ${formatDockToastName(ov.dock.variantName)}${suffix}`,
          'ok',
          'hardware-connect',
        );
        return true;
      }
      return false;
    },
    [applyOverview, pushToast],
  );

  const handleConnect = useCallback(
    async (target?: 'apex6' | 'dock') => {
      const requestedTarget = target ?? null;
      connectTargetRef.current = requestedTarget;
      connectingFlowRef.current = true;
      setConnecting(true);
      setConnectHelpNote(null);
      setConnectInitialStage('auto');
      setConnectUpgradeReason(null);
      try {
        if (webHidStation.hasConnectedHardware() || isWebHidOverview(overview)) {
          const ov = await refreshWebHidHardware();
          if (await finalizeConnectedOverview(ov, 'Browser USB', requestedTarget)) return;
          setConnectHelpNote(
            requestedTarget === 'apex6'
              ? 'Click Connect and pick your Flydigi controller or 2.4 GHz receiver in the browser dialog.'
              : requestedTarget === 'dock'
                ? 'Click Connect and pick your CD2 Charging Dock in the browser dialog.'
                : null,
          );
          setConnectHelpOpen(true);
          return;
        }
        const ov = await api.refresh();
        if (await finalizeConnectedOverview(ov, undefined, requestedTarget)) return;
        setConnectHelpNote(
          requestedTarget === 'apex6'
            ? 'Companion is running, but no Flydigi controller was detected.'
            : requestedTarget === 'dock'
              ? 'Companion is running, but no CD2 Charging Dock was detected.'
              : 'Companion is running, but no Flydigi controller or dock was detected.',
        );
        setConnectHelpOpen(true);
      } catch {
        setOverview(null);
        prevConnectedRef.current = { controller: false, dock: false };
        if (connectHelpOpen) {
          setConnectHelpNote('Still waiting for the Flydigi companion on 127.0.0.1:18757.');
        }
        setConnectHelpOpen(true);
      } finally {
        connectingFlowRef.current = false;
        setConnecting(false);
      }
    },
    [connectHelpOpen, finalizeConnectedOverview, overview],
  );

  const handleDismissCompanionNudge = useCallback(() => {
    setCompanionNudgeOpen(false);
    setCompanionNudgeDismissed(true);
    try {
      window.sessionStorage.setItem('flydigi.companionNudgeDismissed', '1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleOpenCompanionSetup = useCallback((reason?: string) => {
    connectTargetRef.current = null;
    setCompanionNudgeOpen(false);
    setConnectHelpNote(null);
    setConnectInitialStage('download');
    setConnectUpgradeReason(
      reason ??
        'Adds firmware updates, X-Haptics audio and telemetry, custom LCD uploads, and live macro recording',
    );
    setConnectHelpOpen(true);
  }, []);

  const handleConnectWebHid = useCallback(async () => {
    const target = connectTargetRef.current;
    connectingFlowRef.current = true;
    try {
      const ov = await connectViaWebHid();
      if (await finalizeConnectedOverview(ov, 'Browser USB', target)) return;
      throw new Error(
        target === 'dock'
          ? 'Could not read CD2 Charging Dock info. Make sure the dock is selected and connected over USB.'
          : 'Could not read controller info. Make sure the controller is powered on and in PC / Dongle mode.',
      );
    } finally {
      connectingFlowRef.current = false;
    }
  }, [finalizeConnectedOverview]);

  const handleCloseConnectWizard = useCallback(() => {
    setConnectHelpOpen(false);
    setConnectInitialStage('auto');
    setConnectUpgradeReason(null);
    connectTargetRef.current = null;
    try {
      window.sessionStorage.setItem('flydigi.wizardDismissed', '1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleAutoProbe = useCallback(async (): Promise<boolean> => {
    try {
      const wasWebHid = webHidStation.hasConnectedHardware() || isWebHidOverview(overview);
      const ov = await probeDaemonOnly(true);
      const hasDaemonHardware = Boolean(ov.controller?.connected || ov.dock?.connected);
      if (!hasDaemonHardware && webHidStation.hasConnectedHardware()) {
        return false;
      }
      return await finalizeConnectedOverview(ov, wasWebHid ? 'local companion' : undefined);
    } catch {
      if (!webHidStation.hasConnectedHardware()) {
        setOverview(null);
      }
      return false;
    }
  }, [finalizeConnectedOverview, overview]);

  const isWebHidActive = isWebHidOverview(overview);
  const pageHasCompanionPrompt =
    device === 'dock' ||
    (device === 'apex6' &&
      ((apexSection === 'settings' &&
        (activeSubTab === 'firmware' || activeSubTab === 'tester')) ||
        (apexSection === 'haptics' && activeSubTab === 'xhaptics') ||
        apexSection === 'lcd'));

  useEffect(() => {
    if (
      !isWebHidActive ||
      companionNudgeDismissed ||
      connectHelpOpen ||
      cmdOpen ||
      pageHasCompanionPrompt
    ) {
      setCompanionNudgeOpen(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setCompanionNudgeOpen(true);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isWebHidActive, companionNudgeDismissed, connectHelpOpen, cmdOpen, pageHasCompanionPrompt]);

  useEffect(() => {
    void loadAll(false);
    return webHidStation.subscribe(() => {
      if (webHidStation.hasConnectedHardware()) {
        const ov = webHidStation.getOverview();
        const prev = prevConnectedRef.current;
        const ctrlNow = Boolean(ov.controller?.connected);
        const dockNow = Boolean(ov.dock?.connected);
        prevConnectedRef.current = { controller: ctrlNow, dock: dockNow };

        if (ctrlNow && !prev.controller) {
          void applyOverview(ov);
          if (initialLoadDoneRef.current && !connectingFlowRef.current && ov.controller) {
            pushToast(
              `Connected ${ov.controller.modelName} via Browser USB`,
              'ok',
              'hardware-connect',
            );
          }
          return;
        }
        setOverview(ov);
        if (
          dockNow &&
          !prev.dock &&
          initialLoadDoneRef.current &&
          !connectingFlowRef.current &&
          ov.dock
        ) {
          pushToast(
            `Connected ${formatDockToastName(ov.dock.variantName)} via Browser USB`,
            'ok',
            'hardware-connect',
          );
        }
      } else {
        prevConnectedRef.current = { controller: false, dock: false };
        setOverview((prev) => (isWebHidOverview(prev) ? null : prev));
      }
    });
  }, [applyOverview, loadAll, pushToast]);

  useEffect(() => {
    let lastPoll = 0;
    const pollOverview = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastPoll < 2_500) return;
      lastPoll = now;
      if (webHidStation.hasConnectedHardware()) {
        setOverview(webHidStation.getOverview());
        void webHidStation.probeMissingDevices();
        return;
      }
      api
        .overview()
        .then((ov) => {
          const hasAny = Boolean(ov.controller?.connected || ov.dock?.connected);
          if (!hasAny && webHidStation.hasConnectedHardware()) return;
          setOverview(ov);
        })
        .catch(() => {});
    };
    const timer = window.setInterval(pollOverview, 15_000);
    window.addEventListener('focus', pollOverview);
    document.addEventListener('visibilitychange', pollOverview);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', pollOverview);
      document.removeEventListener('visibilitychange', pollOverview);
    };
  }, []);

  useEffect(() => {
    const c = overview?.controller;
    if (!c?.connected) return;
    const key = `${c.deviceId}:${c.mainVersion}:${c.rfVersion}:${c.siVersion}:${c.screenVersion}:${c.dongleVersion ?? ''}`;
    if (fwCheckedKeyRef.current === key) return;
    fwCheckedKeyRef.current = key;
    let cancelled = false;
    api
      .checkFirmware(c.dongleVersion?.trim() || undefined)
      .then((res) => {
        if (!cancelled) {
          setFirmwareUpdateCount(res.chips.filter((chip) => chip.updateAvailable).length);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [overview?.controller]);

  const ctrl = overview?.controller ?? null;
  const dock = overview?.dock ?? null;
  const controllerConnected = Boolean(ctrl?.connected);
  const dockConnected = Boolean(dock?.connected);
  const activeSlot = ctrl?.slotStatus.activeSlot ?? 0;

  useEffect(() => {
    if ((device === 'apex6' && !controllerConnected) || (device === 'dock' && !dockConnected)) {
      setDevice('home');
      setMobileRailOpen(false);
    }
  }, [device, controllerConnected, dockConnected]);

  const handleSelectApex = useCallback(
    (section: ApexSection = 'buttons', subTab?: string) => {
      if (!controllerConnected) {
        pushToast('Connect your Flydigi controller first to open the studio.', 'info');
        return;
      }
      setDevice('apex6');
      setApexSection(section);
      if (subTab) setSubTabs((prev) => ({ ...prev, [section]: subTab }));
      setMobileRailOpen(false);
    },
    [controllerConnected, pushToast],
  );

  const handleSelectDock = useCallback(() => {
    if (!dockConnected) {
      pushToast('Connect your CD2 Charging Dock first to customize the matrix.', 'info');
      return;
    }
    setDevice('dock');
    setMobileRailOpen(false);
  }, [dockConnected, pushToast]);

  const handleSwitchSlot = useCallback(
    (slot: number) =>
      runBusy(async () => {
        await api.switchSlot(slot);
        await loadAll(false);
        pushToast(`Switched to Onboard Slot ${slot + 1}`, 'ok');
      }),
    [loadAll, pushToast, runBusy],
  );

  const handleToggleDockSetting = useCallback(
    (key: keyof Omit<DockSettings, 'brightness'>) => {
      const current = overview?.dock?.settings;
      if (!current) return Promise.resolve();
      return runBusy(async () => {
        const updatedDock = await api.putDockSettings(toggleDockSettingWithGuard(current, key));
        setOverview((prev) => (prev ? { ...prev, dock: updatedDock } : prev));
        pushToast('CD2 Dock behavior updated and verified', 'ok');
      });
    },
    [overview?.dock?.settings, pushToast, runBusy],
  );

  const handleCommitGlobal = useCallback(
    (next: GlobalConfig) =>
      runBusy(async () => {
        const res = await api.putGlobal(next);
        setGlobalCfg(res.config);
        setLastCrc(res.crc16);
        setDirty(false);
        pushToast(`Global settings written · CRC16 ${res.crc16}`, 'ok');
      }),
    [pushToast, runBusy],
  );

  const handleCommitMapping = useCallback(
    (next: MappingConfig) =>
      runBusy(async () => {
        const res = await api.putMapping(next, false);
        setMapping(res.mapping);
        setLastCrc(res.crc16);
        setDirty(false);
        pushToast(
          `Mapping applied (${res.byteLen} B) · CRC16 ${res.crc16}${res.verified ? ' · Verified' : ''}`,
          'ok',
        );
      }),
    [pushToast, runBusy],
  );

  const handleCommitLighting = useCallback(
    (next: LightingConfig) =>
      runBusy(async () => {
        const res = await api.putLighting(next, false);
        setLighting(res.lighting);
        setLastCrc(res.crc16);
        setDirty(false);
        pushToast(`Lighting applied · CRC16 ${res.crc16}`, 'ok');
      }),
    [pushToast, runBusy],
  );

  const handleSaveToFlash = useCallback(
    () =>
      runBusy(async () => {
        if (dirty) {
          await api.putMapping(mapping, false);
          await api.putLighting(lighting, false);
        }
        const res = await api.saveToFlash();
        setDirty(false);
        const mapCrc = res.crc16?.mapping ?? lastCrc;
        setLastCrc(mapCrc);
        pushToast(`Saved to onboard flash · CRC16 ${mapCrc}`, 'ok');
        setOverview(await api.overview());
      }),
    [dirty, lastCrc, lighting, mapping, pushToast, runBusy],
  );

  const toggleDevMode = useCallback(() => {
    setDevMode((prev) => {
      if (prev) {
        setEditionOverride(null);
        setModelOverrideId(null);
      }
      return !prev;
    });
  }, []);

  const handleSetEditionOverride = useCallback((id: EditionThemeId | null) => {
    setEditionOverride(id);
    if (id !== null) setModelOverrideId(null);
  }, []);

  const handleSetModelOverride = useCallback((id: number | null) => {
    setModelOverrideId(id);
    if (id !== null) setEditionOverride(null);
  }, []);

  const ctrlAssets = useMemo(
    () => resolveControllerAssets(ctrl, editionOverride, modelOverrideId),
    [ctrl, editionOverride, modelOverrideId],
  );
  const dockAssets = useMemo(() => resolveDockAssets(dock, editionOverride), [dock, editionOverride]);

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {srStatus}
      </div>

      <div className="app-frame" inert={cmdOpen || connectHelpOpen || undefined}>
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>

        {device === 'home' ? (
          <DevicesHome
            overview={overview}
            globalCfg={globalCfg}
            editionTheme={editionTheme}
            detectedEdition={detectedEdition}
            editionOverride={editionOverride}
            modelOverrideId={modelOverrideId}
            capabilities={capabilities}
            stageDevice={homeStageDevice}
            onStageDeviceChange={setHomeStageDevice}
            loading={busy}
            connecting={connecting}
            devMode={devMode}
            onConnect={(target) => void handleConnect(target)}
            onSelectApex={handleSelectApex}
            onSelectDock={handleSelectDock}
            onSwitchSlot={(slot) => void handleSwitchSlot(slot)}
            onToggleDockSetting={(key) => void handleToggleDockSetting(key)}
            onRefresh={() => void loadAll(true)}
            onToggleDevMode={toggleDevMode}
            onSetEditionOverride={handleSetEditionOverride}
            onSetModelOverride={handleSetModelOverride}
            onOpenCommandPalette={() => setCmdOpen(true)}
          />
        ) : (
          <StudioShell
            device={device}
            apexSection={apexSection}
            activeSubTab={activeSubTab}
            dirty={dirty}
            busy={busy}
            devMode={devMode}
            lastCrc={lastCrc}
            mobileRailOpen={mobileRailOpen}
            firmwareUpdateCount={firmwareUpdateCount}
            overview={overview}
            ctrlAssets={ctrlAssets}
            dockAssets={dockAssets}
            editionTheme={editionTheme}
            capabilities={capabilities}
            studioBodyRef={studioBodyRef}
            onGoHome={() => {
              setDevice('home');
              setMobileRailOpen(false);
            }}
            onToggleMobileRail={() => setMobileRailOpen((o) => !o)}
            onSelectApex={handleSelectApex}
            onSelectDock={handleSelectDock}
            onSelectApexSection={(section) => {
              setApexSection(section);
              setMobileRailOpen(false);
            }}
            onSelectSubTab={(section, subTab) =>
              setSubTabs((prev) => ({ ...prev, [section]: subTab }))
            }
            onSwitchSlot={(slot) => void handleSwitchSlot(slot)}
            onOpenCommandPalette={() => setCmdOpen(true)}
            onOpenCompanionSetup={handleOpenCompanionSetup}
            onToggleDevMode={toggleDevMode}
            onRefresh={() => void loadAll(true)}
            onSaveToFlash={() => void handleSaveToFlash()}
          >
            <StudioViewStage
              device={device}
              apexSection={apexSection}
              activeSubTab={activeSubTab}
              activeLayer={activeLayer}
              overview={overview}
              editionTheme={editionTheme}
              editionOverride={editionOverride}
              modelOverrideId={modelOverrideId}
              capabilities={capabilities}
              globalCfg={globalCfg}
              mapping={mapping}
              lighting={lighting}
              devMode={devMode}
              onChangeLayer={setActiveLayer}
              onChangeGlobal={(next) => {
                setGlobalCfg(next);
                setDirty(true);
              }}
              onCommitGlobal={handleCommitGlobal}
              onChangeMapping={(next) => {
                setMapping(next);
                setDirty(true);
              }}
              onCommitMapping={handleCommitMapping}
              onChangeLighting={(next) => {
                setLighting(next);
                setDirty(true);
              }}
              onCommitLighting={handleCommitLighting}
              onSwitchSlot={handleSwitchSlot}
              onRefresh={() => loadAll(true)}
              onToast={pushToast}
              onUpdatesCountChange={setFirmwareUpdateCount}
              onOpenCompanionSetup={handleOpenCompanionSetup}
            />
          </StudioShell>
        )}

        <AnimatePresence>
          {dirty && controllerConnected && device !== 'home' && (
            <motion.div
              className="floating-save-bar"
              role="status"
              aria-live="polite"
              initial={reduceMotion ? { opacity: 0, x: '-50%' } : { opacity: 0, y: 12, x: '-50%' }}
              animate={{ opacity: 1, y: 0, x: '-50%' }}
              exit={reduceMotion ? { opacity: 0, x: '-50%' } : { opacity: 0, y: 12, x: '-50%' }}
              transition={SPRING_SNAPPY}
            >
              <span className="floating-save-text">
                <FlashMemoryGlyph tone="warn" size={15} />
                Unsaved changes on Slot {activeSlot + 1}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void loadAll(false)}
              >
                Discard
              </button>
              <button
                type="button"
                className="btn btn-accent btn-sm"
                disabled={busy}
                onClick={() => void handleSaveToFlash()}
              >
                <FloppyDisk size={14} aria-hidden="true" />
                <span>Save to flash</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        activeDevice={device}
        activeSlot={activeSlot}
        devMode={devMode}
        isWebHid={isWebHidOverview(overview)}
        controllerConnected={controllerConnected}
        dockConnected={dockConnected}
        controllerLabel={ctrlAssets.title.replace(/^Flydigi\s+/i, '')}
        capabilities={capabilities}
        onGoHome={() => setDevice('home')}
        onConnect={() =>
          void handleConnect(
            dockConnected && !controllerConnected
              ? 'apex6'
              : controllerConnected && !dockConnected
                ? 'dock'
                : undefined,
          )
        }
        onOpenCompanionSetup={() => handleOpenCompanionSetup()}
        onSelectApex={handleSelectApex}
        onSelectDock={handleSelectDock}
        onSwitchSlot={(slot) => void handleSwitchSlot(slot)}
        onToggleDevMode={toggleDevMode}
        onRefresh={() => void loadAll(true)}
        onSaveToFlash={() => void handleSaveToFlash()}
      />

      <CompanionNudge
        open={companionNudgeOpen}
        placement={device === 'home' ? 'home' : 'studio'}
        onInstall={() => {
          handleDismissCompanionNudge();
          handleOpenCompanionSetup();
        }}
        onDismiss={handleDismissCompanionNudge}
      />

      <DaemonConnectModal
        open={connectHelpOpen}
        connecting={connecting}
        daemonReachable={overview !== null && !isWebHidOverview(overview)}
        alreadyConnectedWebHid={isWebHidOverview(overview)}
        initialStage={connectInitialStage}
        upgradeReason={connectUpgradeReason}
        statusNote={connectHelpNote}
        onClose={handleCloseConnectWizard}
        onConnectWebHid={handleConnectWebHid}
        onRetry={() => void handleConnect(connectTargetRef.current ?? undefined)}
        onAutoProbe={handleAutoProbe}
      />

      <Toaster
        theme="light"
        position="bottom-center"
        visibleToasts={2}
        richColors
        closeButton
        toastOptions={{
          style: {
            fontFamily: 'var(--font-sans)',
            fontSize: '0.8125rem',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-default)',
          },
        }}
      />
    </>
  );
};
