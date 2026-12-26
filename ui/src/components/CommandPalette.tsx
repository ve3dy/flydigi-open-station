import React, { useEffect } from 'react';
import { Command } from 'cmdk';
import { AnimatePresence, motion } from 'motion/react';
import {
  Code,
  FolderKanban,
  Gamepad2,
  Grid3x3,
  Home,
  Monitor,
  Moon,
  RefreshCw,
  Save,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Sun,
} from 'lucide-react';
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
  { section: 'buttons', label: 'Buttons & rear paddles', keywords: 'remap m1 m6 layers xmul', icon: <Gamepad2 size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'controls', subTab: 'sticks', label: 'Sticks & response curves', keywords: 'deadzone hall calibration curves', icon: <Sliders size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'controls', subTab: 'triggers', label: 'Adaptive triggers & VCM', keywords: 'force feedback hair rapid trigger', icon: <Sliders size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'controls', subTab: 'gyro', label: 'Motion & gyro aiming', keywords: 'imu tilt inclinometer', icon: <Sliders size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'haptics', subTab: 'lighting', label: 'RGB lighting & vibration', keywords: 'led color rumble motors', icon: <Sparkles size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'haptics', subTab: 'xhaptics', label: 'X-Haptics audio engine', keywords: 'dsp pipewire racing telemetry', icon: <Sparkles size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'lcd', label: 'Smart LCD screen (160×80)', keywords: 'gif oled stock zzz animation', icon: <Monitor size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'profiles', subTab: 'slots', label: 'Profiles & onboard slots', keywords: 'backup restore ss5 import', icon: <FolderKanban size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'profiles', subTab: 'macros', label: 'Macro recorder & timeline', keywords: 'macro steps timing', icon: <FolderKanban size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'settings', subTab: 'general', label: 'Controller settings', keywords: 'polling rate sleep resolution', icon: <Settings size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'settings', subTab: 'tester', label: 'Live input tester & calibration', keywords: 'test buttons sticks calibration', icon: <Settings size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
  { section: 'settings', subTab: 'firmware', label: 'Firmware updates', keywords: 'ota flash update version', icon: <Settings size={16} strokeWidth={1.5} absoluteStrokeWidth /> },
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
          aria-label="Quick command menu"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onOpenChange(false);
          }}
        >
          <motion.div
            className="cmdk-dialog-wrap"
            initial={{ opacity: 0, scale: 0.96, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={SPRING_OVERLAY}
          >
            <Command className="cmdk-dialog" label="Flydigi Open Stations Command Menu">
              <div className="cmdk-input-wrap">
                <Search size={16} strokeWidth={1.5} absoluteStrokeWidth className="cmdk-search-icon" aria-hidden="true" />
                <Command.Input autoFocus className="cmdk-input" placeholder="Jump to a device, setting, or action…" />
                <kbd className="cmdk-kbd">Esc</kbd>
              </div>

              <Command.List className="cmdk-list">
                <Command.Empty className="cmdk-empty">No matching device controls</Command.Empty>

                <Command.Group heading="Devices" className="cmdk-group">
                  <Command.Item value="all devices home gallery" className="cmdk-item" onSelect={() => run(onGoHome)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        <Home size={16} strokeWidth={1.5} absoluteStrokeWidth />
                      </span>
                      <span>All devices home</span>
                    </span>
                    {activeDevice === 'home' && <span className="chip chip-cobalt">Current</span>}
                  </Command.Item>
                  <Command.Item value="cd2 charging dock 162 led matrix" className="cmdk-item" onSelect={() => run(onSelectDock)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        <Grid3x3 size={16} strokeWidth={1.5} absoluteStrokeWidth />
                      </span>
                      <span>Flydigi CD2 Charging Dock</span>
                    </span>
                    {activeDevice === 'dock' && <span className="chip chip-cobalt">Current</span>}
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
                      {activeSlot === slot && <span className="chip chip-ok">Active</span>}
                    </Command.Item>
                  ))}
                </Command.Group>

                <Command.Group heading="Actions" className="cmdk-group">
                  {connected && (
                    <Command.Item value="save flash persist hardware" className="cmdk-item" onSelect={() => run(onSaveToFlash)}>
                      <span className="cmdk-item-lead">
                        <span className="cmdk-item-icon">
                          <Save size={16} strokeWidth={1.5} absoluteStrokeWidth />
                        </span>
                        <span>Save changes to controller flash</span>
                      </span>
                    </Command.Item>
                  )}
                  <Command.Item value="refresh rescan devices" className="cmdk-item" onSelect={() => run(onRefresh)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        <RefreshCw size={16} strokeWidth={1.5} absoluteStrokeWidth />
                      </span>
                      <span>Refresh connected devices</span>
                    </span>
                  </Command.Item>
                  <Command.Item value="theme dark light appearance" className="cmdk-item" onSelect={() => run(onToggleTheme)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        {theme === 'dark' ? (
                          <Sun size={16} strokeWidth={1.5} absoluteStrokeWidth />
                        ) : (
                          <Moon size={16} strokeWidth={1.5} absoluteStrokeWidth />
                        )}
                      </span>
                      <span>Switch to {theme === 'dark' ? 'Light' : 'Dark'} appearance</span>
                    </span>
                  </Command.Item>
                  <Command.Item value="developer diagnostics raw hex mode" className="cmdk-item" onSelect={() => run(onToggleDevMode)}>
                    <span className="cmdk-item-lead">
                      <span className="cmdk-item-icon">
                        <Code size={16} strokeWidth={1.5} absoluteStrokeWidth />
                      </span>
                      <span>{devMode ? 'Disable' : 'Enable'} developer diagnostics</span>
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
