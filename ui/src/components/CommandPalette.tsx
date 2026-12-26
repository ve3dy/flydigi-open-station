import React, { useEffect, useRef } from 'react';
import { Command } from 'cmdk';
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
  SlidersHorizontal,
  Stack,
  Waveform,
} from '@phosphor-icons/react';
import type { ApexSection, DeviceRoute } from '../views/DevicesHome';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeDevice: DeviceRoute;
  activeSlot: number;
  devMode: boolean;
  connected: boolean;
  onGoHome: () => void;
  onSelectApex: (section: ApexSection, subTab?: string) => void;
  onSelectDock: () => void;
  onSwitchSlot: (slot: number) => void;
  onToggleDevMode: () => void;
  onRefresh: () => void;
  onSaveToFlash: () => void;
}

const APEX_DESTINATIONS: Array<{
  label: string;
  keywords: string;
  section: ApexSection;
  subTab?: string;
  icon: React.ReactNode;
}> = [
  { label: 'Buttons & Layers', keywords: 'remap paddles m1 m6 shift layers', section: 'buttons', icon: <GameController size={15} /> },
  { label: 'Sticks & Curves', keywords: 'deadzone sensitivity outer ring response', section: 'controls', subTab: 'sticks', icon: <SlidersHorizontal size={15} /> },
  { label: 'Triggers & VCM Haptics', keywords: 'lt rt adaptive force feedback weapon recoil', section: 'controls', subTab: 'triggers', icon: <SlidersHorizontal size={15} /> },
  { label: 'Gyro & Motion Aim', keywords: 'tilt accelerometer sensitivity', section: 'controls', subTab: 'gyro', icon: <SlidersHorizontal size={15} /> },
  { label: 'RGB & Vibration', keywords: 'lighting led motors grip rumble', section: 'haptics', subTab: 'lighting', icon: <Waveform size={15} /> },
  { label: 'X-Haptics Audio & UDP', keywords: 'pipewire dsp racing forza f1 waveform', section: 'haptics', subTab: 'xhaptics', icon: <Waveform size={15} /> },
  { label: '160×80 LCD Screen Studio', keywords: 'gif lvgl animation upload restore stock', section: 'lcd', icon: <Monitor size={15} /> },
  { label: 'Profiles & Backups', keywords: 'slots export import ss5 json restore', section: 'profiles', subTab: 'slots', icon: <Stack size={15} /> },
  { label: 'Macro Recorder', keywords: 'combo actions timing sequence', section: 'profiles', subTab: 'macros', icon: <Stack size={15} /> },
  { label: 'General Hardware Settings', keywords: 'polling rate sleep calibration resolution', section: 'settings', subTab: 'general', icon: <GearSix size={15} /> },
  { label: 'Live Input Tester & Calibration', keywords: 'evdev sticks triggers rumble raw hex', section: 'settings', subTab: 'tester', icon: <GearSix size={15} /> },
  { label: 'Firmware Updates (OTA)', keywords: 'flash multi chip si rf screen dongle backup', section: 'settings', subTab: 'firmware', icon: <GearSix size={15} /> },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  activeDevice,
  activeSlot,
  devMode,
  connected,
  onGoHome,
  onSelectApex,
  onSelectDock,
  onSwitchSlot,
  onToggleDevMode,
  onRefresh,
  onSaveToFlash,
}) => {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef<boolean>(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLElement) {
        previousFocusRef.current = activeEl;
      }
      wasOpenRef.current = true;
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        requestAnimationFrame(() => {
          prev.focus();
        });
      }
    }
  }, [open]);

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
    onOpenChange(false);
    fn();
  };

  if (!open) return null;

  /* Keyboard-initiated ⌘K palette renders with 0ms delay (no open/close animation). */
  return (
    <div
      className="cmdk-backdrop"
      role="presentation"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="cmdk-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Flydigi Open Station Command Menu"
        onClick={(e) => e.stopPropagation()}
      >
            <Command label="Command Menu">
              <div className="cmdk-input-wrap">
                <MagnifyingGlass size={16} aria-hidden="true" />
                <Command.Input
                  ref={inputRef}
                  className="cmdk-input"
                  placeholder="Jump to studio, switch slot, or run action..."
                />
                <kbd className="cmdk-esc">ESC</kbd>
              </div>

              <Command.List className="cmdk-list">
                <Command.Empty className="cmdk-empty">
                  No matching studio or command.
                </Command.Empty>

                <Command.Group heading="Navigation" className="cmdk-group">
                  {activeDevice !== 'home' && (
                    <Command.Item
                      className="cmdk-item"
                      value="Hardware Stage Home All Devices"
                      onSelect={() => run(onGoHome)}
                    >
                      <House size={15} />
                      <span>Hardware Stage</span>
                      <span className="cmdk-meta">Home</span>
                    </Command.Item>
                  )}

                  {APEX_DESTINATIONS.map((dest) => (
                    <Command.Item
                      key={dest.label}
                      className="cmdk-item"
                      value={`${dest.label} ${dest.keywords}`}
                      onSelect={() => run(() => onSelectApex(dest.section, dest.subTab))}
                    >
                      {dest.icon}
                      <span>{dest.label}</span>
                      <span className="cmdk-meta">Apex 6</span>
                    </Command.Item>
                  ))}

                  <Command.Item
                    className="cmdk-item"
                    value="CD2 Charging Dock 162 LED Matrix Presets Restore Stock"
                    onSelect={() => run(onSelectDock)}
                  >
                    <GridFour size={15} />
                    <span>CD2 162-LED Dock Studio</span>
                    <span className="cmdk-meta">Dock</span>
                  </Command.Item>
                </Command.Group>

                <Command.Group heading="Onboard Slots" className="cmdk-group">
                  {[0, 1, 2, 3].map((slot) => (
                    <Command.Item
                      key={slot}
                      className="cmdk-item"
                      disabled={!connected}
                      value={`Switch to Onboard Profile Slot ${slot + 1} P${slot + 1}`}
                      onSelect={() => run(() => onSwitchSlot(slot))}
                    >
                      <span className="cmdk-slot-tag mono">P{slot + 1}</span>
                      <span>Switch to Onboard Slot {slot + 1}</span>
                      {activeSlot === slot && <span className="cmdk-meta active">Active</span>}
                    </Command.Item>
                  ))}
                </Command.Group>

                <Command.Group heading="Actions" className="cmdk-group">
                  <Command.Item
                    className="cmdk-item"
                    disabled={!connected}
                    value="Save Changes to Onboard Flash Commit"
                    onSelect={() => run(onSaveToFlash)}
                  >
                    <FloppyDisk size={15} />
                    <span>Save to Onboard Flash</span>
                  </Command.Item>

                  <Command.Item
                    className="cmdk-item"
                    value="Refresh Hardware State Rescan USB HID"
                    onSelect={() => run(onRefresh)}
                  >
                    <ArrowsClockwise size={15} />
                    <span>Refresh Hardware State</span>
                  </Command.Item>

                  <Command.Item
                    className="cmdk-item"
                    value="Toggle Dev Mode Protocol Diagnostics Raw Hex Edition Preview"
                    onSelect={() => run(onToggleDevMode)}
                  >
                    <Code size={15} />
                    <span>{devMode ? 'Disable Dev Mode' : 'Enable Dev Mode'}</span>
                  </Command.Item>
                </Command.Group>
              </Command.List>
            </Command>
      </div>
    </div>
  );
};
