import React, { useEffect } from 'react';
import { Command } from 'cmdk';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowsClockwise,
  Code,
  FloppyDisk,
  GameController,
  GearSix,
  GridFour,
  House,
  MagnifyingGlass,
  Monitor,
  Moon,
  SlidersHorizontal,
  Stack,
  Sun,
  Waveform,
} from '@phosphor-icons/react';
import type { ApexSection, DeviceRoute } from '../views/DevicesHome';
import { SPRING_OVERLAY } from '../utils/springs';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeDevice: DeviceRoute;
  activeSlot: number;
  theme: 'dark' | 'light';
  devMode: boolean;
  connected: boolean;
  onGoHome: () => void;
  onSelectApex: (section: ApexSection, subTab?: string) => void;
  onSelectDock: () => void;
  onSwitchSlot: (slot: number) => void;
  onToggleTheme: () => void;
  onToggleDevMode: () => void;
  onRefresh: () => void;
  onSaveToFlash: () => void;
}

const APEX_DESTINATIONS: Array<{
  section: ApexSection;
  subTab?: string;
  label: string;
  keywords: string;
  icon: React.ReactNode;
}> = [
  { section: 'buttons', label: 'Buttons & rear paddles', keywords: 'remap m1 m6 layers xmul', icon: <GameController /> },
  { section: 'controls', subTab: 'sticks', label: 'Sticks & response curves', keywords: 'deadzone hall calibration curves', icon: <SlidersHorizontal /> },
  { section: 'controls', subTab: 'triggers', label: 'Adaptive triggers & VCM', keywords: 'force feedback hair rapid trigger', icon: <SlidersHorizontal /> },
  { section: 'controls', subTab: 'gyro', label: 'Motion & gyro aiming', keywords: 'imu tilt inclinometer', icon: <SlidersHorizontal /> },
  { section: 'haptics', subTab: 'lighting', label: 'RGB lighting & vibration', keywords: 'led color rumble motors', icon: <Waveform /> },
  { section: 'haptics', subTab: 'xhaptics', label: 'X-Haptics audio engine', keywords: 'dsp pipewire racing telemetry', icon: <Waveform /> },
  { section: 'lcd', label: 'Smart LCD screen (160×80)', keywords: 'gif oled stock zzz animation', icon: <Monitor /> },
  { section: 'profiles', subTab: 'slots', label: 'Profiles & onboard slots', keywords: 'backup restore ss5 import', icon: <Stack /> },
  { section: 'profiles', subTab: 'macros', label: 'Macro recorder & timeline', keywords: 'macro steps timing', icon: <Stack /> },
  { section: 'settings', subTab: 'general', label: 'Controller settings', keywords: 'polling rate sleep resolution', icon: <GearSix /> },
  { section: 'settings', subTab: 'tester', label: 'Live input tester & calibration', keywords: 'test buttons sticks calibration', icon: <GearSix /> },
  { section: 'settings', subTab: 'firmware', label: 'Firmware updates', keywords: 'ota flash update version', icon: <GearSix /> },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  activeDevice,
  activeSlot,
  theme,
  devMode,
  connected,
  onGoHome,
  onSelectApex,
  onSelectDock,
  onSwitchSlot,
  onToggleTheme,
  onToggleDevMode,
  onRefresh,
  onSaveToFlash,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === 'Escape' && open) {
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const run = (fn: () => void) => {
    fn();
    onOpenChange(false);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="cmdk-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Command menu"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onOpenChange(false);
          }}
        >
          <motion.div
            className="cmdk-dialog-wrap"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={SPRING_OVERLAY}
          >
            <Command className="cmdk-dialog" label="Flydigi Open Stations Command Menu">
              <div className="cmdk-input-wrap">
                <MagnifyingGlass size={16} className="cmdk-search-icon" aria-hidden="true" />
                <Command.Input autoFocus className="cmdk-input" placeholder="Search" />
                <kbd className="cmdk-kbd">Esc</kbd>
              </div>

              <Command.List className="cmdk-list">
                <Command.Empty className="cmdk-empty">No matching controls</Command.Empty>

                <Command.Group heading="Devices" className="cmdk-group">
                  <Command.Item value="all devices home gallery" className="cmdk-item" onSelect={() => run(onGoHome)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        <House />
                      </span>
                      <span>All devices</span>
                    </span>
                    {activeDevice === 'home' && <span className="meta-tag mono">Current</span>}
                  </Command.Item>
                  <Command.Item value="cd2 charging dock 162 led matrix" className="cmdk-item" onSelect={() => run(onSelectDock)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        <GridFour />
                      </span>
                      <span>Flydigi CD2 Dock</span>
                    </span>
                    {activeDevice === 'dock' && <span className="meta-tag mono">Current</span>}
                  </Command.Item>
                </Command.Group>

                <Command.Group heading="Controller studio" className="cmdk-group">
                  {APEX_DESTINATIONS.map((dest) => (
                    <Command.Item
                      key={`${dest.section}-${dest.subTab ?? ''}`}
                      value={`${dest.label} ${dest.keywords}`}
                      className="cmdk-item"
                      onSelect={() => run(() => onSelectApex(dest.section, dest.subTab))}
                    >
                      <span className="cmdk-item-lead">
                        <span className="cmdk-item-icon">{dest.icon}</span>
                        <span>{dest.label}</span>
                      </span>
                    </Command.Item>
                  ))}
                </Command.Group>

                <Command.Group heading="Onboard slots" className="cmdk-group">
                  {[0, 1, 2, 3].map((slot) => (
                    <Command.Item
                      key={slot}
                      value={`slot ${slot + 1} profile onboard p${slot + 1}`}
                      className="cmdk-item"
                      onSelect={() => run(() => onSwitchSlot(slot))}
                    >
                      <span className="cmdk-item-lead">
                        <span className="cmdk-slot-tag">P{slot + 1}</span>
                        <span>Switch to Onboard Slot {slot + 1}</span>
                      </span>
                      {activeSlot === slot && (
                        <span className="status-inline ok">
                          <span className="status-dot ok" />
                          Active
                        </span>
                      )}
                    </Command.Item>
                  ))}
                </Command.Group>

                <Command.Group heading="Actions" className="cmdk-group">
                  {connected && (
                    <Command.Item value="save flash persist hardware" className="cmdk-item" onSelect={() => run(onSaveToFlash)}>
                      <span className="cmdk-item-lead">
                        <span className="cmdk-item-icon">
                          <FloppyDisk />
                        </span>
                        <span>Save changes to controller flash</span>
                      </span>
                    </Command.Item>
                  )}
                  <Command.Item value="refresh rescan devices" className="cmdk-item" onSelect={() => run(onRefresh)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        <ArrowsClockwise />
                      </span>
                      <span>Refresh connected devices</span>
                    </span>
                  </Command.Item>
                  <Command.Item value="theme dark light appearance" className="cmdk-item" onSelect={() => run(onToggleTheme)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        {theme === 'dark' ? <Sun /> : <Moon />}
                      </span>
                      <span>Switch to {theme === 'dark' ? 'Light' : 'Dark'} appearance</span>
                    </span>
                  </Command.Item>
                  <Command.Item value="dev mode debug developer diagnostics raw hex" className="cmdk-item" onSelect={() => run(onToggleDevMode)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        <Code />
                      </span>
                      <span>{devMode ? 'Disable' : 'Enable'} Dev mode</span>
                    </span>
                  </Command.Item>
                </Command.Group>
              </Command.List>
            </Command>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
