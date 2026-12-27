import React, { useEffect, useRef } from 'react';
import { Command } from 'cmdk';
import {
  ArrowsClockwise,
  Code,
  DownloadSimple,
  FloppyDisk,
  GameController,
  GearSix,
  GridFour,
  House,
  MagnifyingGlass,
  Monitor,
  Plus,
  SlidersHorizontal,
  Stack,
  Waveform,
} from '@phosphor-icons/react';
import type { ApexSection, DeviceRoute } from '../studio/navigation';
import type { ControllerCapabilities } from '../types/api';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeDevice: DeviceRoute;
  activeSlot: number;
  devMode: boolean;
  isWebHid?: boolean;
  controllerConnected: boolean;
  dockConnected: boolean;
  controllerLabel: string;
  capabilities: ControllerCapabilities;
  onGoHome: () => void;
  onConnect: () => void;
  onOpenCompanionSetup?: () => void;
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
  {
    label: 'Buttons & Shift Layers',
    keywords: 'remap mapping paddles m1 m2 m3 m4 m5 m6 abxy',
    section: 'buttons',
    icon: <GameController size={15} aria-hidden="true" />,
  },
  {
    label: 'Thumbsticks & Response Curves',
    keywords: 'sticks deadzone outer ring curve sensitivity',
    section: 'controls',
    subTab: 'sticks',
    icon: <SlidersHorizontal size={15} aria-hidden="true" />,
  },
  {
    label: 'Triggers & Adaptive Force (VCM)',
    keywords: 'lt rt trigger force wall rapid trigger weapon scenes',
    section: 'controls',
    subTab: 'triggers',
    icon: <SlidersHorizontal size={15} aria-hidden="true" />,
  },
  {
    label: 'Gyroscope & Motion Aim',
    keywords: 'imu gyro tilt motion mouse stick aim',
    section: 'controls',
    subTab: 'gyro',
    icon: <SlidersHorizontal size={15} aria-hidden="true" />,
  },
  {
    label: 'RGB Lighting & Vibration',
    keywords: 'led rgb color breathing gradient rumble motor',
    section: 'haptics',
    subTab: 'lighting',
    icon: <Waveform size={15} aria-hidden="true" />,
  },
  {
    label: 'X-Haptics Audio Engine',
    keywords: 'pipewire pulseaudio audio haptic udp racing telemetry',
    section: 'haptics',
    subTab: 'xhaptics',
    icon: <Waveform size={15} aria-hidden="true" />,
  },
  {
    label: 'LCD Screen & Stock Animation',
    keywords: 'oled gif animation custom screen restore stock',
    section: 'lcd',
    icon: <Monitor size={15} aria-hidden="true" />,
  },
  {
    label: 'Onboard Slots & Backups',
    keywords: 'profiles backup restore p1 p2 p3 p4 export import',
    section: 'profiles',
    subTab: 'slots',
    icon: <Stack size={15} aria-hidden="true" />,
  },
  {
    label: 'Hardware Macros',
    keywords: 'macro sequence record combo',
    section: 'profiles',
    subTab: 'macros',
    icon: <Stack size={15} aria-hidden="true" />,
  },
  {
    label: 'General Hardware Settings',
    keywords: 'polling rate 1000hz sleep calibration takeover',
    section: 'settings',
    subTab: 'general',
    icon: <GearSix size={15} aria-hidden="true" />,
  },
  {
    label: 'Live Input Tester',
    keywords: 'evdev gamepad test sticks triggers',
    section: 'settings',
    subTab: 'tester',
    icon: <GearSix size={15} aria-hidden="true" />,
  },
  {
    label: 'Multi-Chip Firmware Updater',
    keywords: 'ota flash update main rf si screen dongle',
    section: 'settings',
    subTab: 'firmware',
    icon: <GearSix size={15} aria-hidden="true" />,
  },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onOpenChange,
  activeDevice,
  activeSlot,
  devMode,
  isWebHid = false,
  controllerConnected,
  dockConnected,
  controllerLabel,
  capabilities,
  onGoHome,
  onConnect,
  onOpenCompanionSetup,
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

  const anyConnected = controllerConnected || dockConnected;
  const visibleDestinations = APEX_DESTINATIONS.filter((dest) => {
    if (dest.section === 'lcd' && !capabilities.hasScreen) return false;
    if (dest.subTab === 'gyro' && !capabilities.hasGyro) return false;
    if (dest.subTab === 'xhaptics' && !capabilities.hasXhaptics) return false;
    return true;
  }).map((dest) => {
    if (dest.subTab === 'triggers') {
      const label = capabilities.hasVcmTriggers
        ? 'Triggers & Adaptive Force (VCM)'
        : capabilities.hasForceTriggers
          ? 'Triggers & ForceAdapt'
          : 'Triggers & Response Curves';
      return { ...dest, label };
    }
    if (dest.subTab === 'lighting' && !capabilities.hasRgb) {
      return { ...dest, label: 'Vibration & Rumble' };
    }
    return dest;
  });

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
        aria-label="Flydigi Open Station command menu"
        onClick={(e) => e.stopPropagation()}
      >
        <Command label="Command menu">
          <div className="cmdk-input-wrap">
            <MagnifyingGlass size={16} aria-hidden="true" />
            <Command.Input
              ref={inputRef}
              className="cmdk-input"
              placeholder="Search commands"
            />
            <kbd className="cmdk-esc">ESC</kbd>
          </div>

          <Command.List className="cmdk-list">
            <Command.Empty className="cmdk-empty">
              No matching studio or command.
            </Command.Empty>

            <Command.Group heading="Connection" className="cmdk-group">
              {isWebHid && onOpenCompanionSetup && (
                <Command.Item
                  className="cmdk-item"
                  value="Install local companion daemon full features firmware xhaptics lcd macros"
                  onSelect={() => run(onOpenCompanionSetup)}
                >
                  <DownloadSimple size={15} weight="bold" aria-hidden="true" />
                  <span>Install local companion</span>
                  <span className="cmdk-meta active">Full features</span>
                </Command.Item>
              )}

              <Command.Item
                className="cmdk-item"
                value="Add device connect daemon USB controller dock"
                onSelect={() => run(onConnect)}
              >
                <Plus size={15} weight="bold" aria-hidden="true" />
                <span>{anyConnected ? 'Scan for another device' : 'Add device'}</span>
              </Command.Item>

              {anyConnected && (
                <Command.Item
                  className="cmdk-item"
                  value="Refresh hardware state Rescan USB HID"
                  onSelect={() => run(onRefresh)}
                >
                  <ArrowsClockwise size={15} aria-hidden="true" />
                  <span>Refresh hardware state</span>
                </Command.Item>
              )}
            </Command.Group>

            {anyConnected && (
              <Command.Group heading="Navigation" className="cmdk-group">
                {activeDevice !== 'home' && (
                  <Command.Item
                    className="cmdk-item"
                    value="Hardware Stage Home All Devices"
                    onSelect={() => run(onGoHome)}
                  >
                    <House size={15} aria-hidden="true" />
                    <span>Hardware stage</span>
                    <span className="cmdk-meta">Home</span>
                  </Command.Item>
                )}

                {controllerConnected &&
                  visibleDestinations.map((dest) => (
                    <Command.Item
                      key={dest.label}
                      className="cmdk-item"
                      value={`${dest.label} ${dest.keywords}`}
                      onSelect={() => run(() => onSelectApex(dest.section, dest.subTab))}
                    >
                      {dest.icon}
                      <span>{dest.label}</span>
                      <span className="cmdk-meta">{controllerLabel}</span>
                    </Command.Item>
                  ))}

                {dockConnected && (
                  <Command.Item
                    className="cmdk-item"
                    value="CD2 Charging Dock 162 LED Matrix Presets Restore Stock"
                    onSelect={() => run(onSelectDock)}
                  >
                    <GridFour size={15} aria-hidden="true" />
                    <span>CD2 162-LED Dock Studio</span>
                    <span className="cmdk-meta">Dock</span>
                  </Command.Item>
                )}
              </Command.Group>
            )}

            {controllerConnected && (
              <Command.Group heading="Onboard slots" className="cmdk-group">
                {[0, 1, 2, 3].map((slot) => (
                  <Command.Item
                    key={slot}
                    className="cmdk-item"
                    value={`Switch to Onboard Profile Slot ${slot + 1} P${slot + 1}`}
                    onSelect={() => run(() => onSwitchSlot(slot))}
                  >
                    <span className="cmdk-slot-tag mono">P{slot + 1}</span>
                    <span>Switch to onboard slot {slot + 1}</span>
                    {activeSlot === slot && <span className="cmdk-meta active">Active</span>}
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            <Command.Group heading="Actions" className="cmdk-group">
              {controllerConnected && (
                <Command.Item
                  className="cmdk-item"
                  value="Save Changes to Onboard Flash Commit"
                  onSelect={() => run(onSaveToFlash)}
                >
                  <FloppyDisk size={15} aria-hidden="true" />
                  <span>Save to onboard flash</span>
                </Command.Item>
              )}

              <Command.Item
                className="cmdk-item"
                value="Toggle Dev Mode Protocol Diagnostics Raw Hex Edition Preview"
                onSelect={() => run(onToggleDevMode)}
              >
                <Code size={15} aria-hidden="true" />
                <span>{devMode ? 'Disable developer mode' : 'Enable developer mode'}</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </div>
    </div>
  );
};
