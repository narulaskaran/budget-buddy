import { MoonIcon, SunIcon, SystemIcon } from "@/components/icons";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Kbd } from "@/components/ui/kbd";
import { Panel, Section } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { PageHeader } from "@/shell/page-header";
import { setTheme, useThemeChoice } from "@/theme/theme";

export function SettingsScreen() {
  const choice = useThemeChoice();
  return (
    <>
      <PageHeader title="Settings" aside="Make it yours." />
      <div className="flex max-w-2xl flex-col gap-8">
        <Section title="Appearance">
          <Panel className="flex flex-col gap-3 p-4 md:p-6">
            <SegmentedControl
              label="Theme"
              value={choice}
              onChange={setTheme}
              className="flex w-full sm:w-fit"
              options={[
                { value: "system", label: "System", icon: <SystemIcon /> },
                { value: "light", label: "Light", icon: <SunIcon /> },
                { value: "dark", label: "Dark", icon: <MoonIcon /> },
              ]}
            />
            <p className="text-small text-ink-3">
              {choice === "system"
                ? "Follows this device, day and night."
                : `Always ${choice} on this device.`}
            </p>
            <p className="text-small text-ink-3 pointer-coarse:hidden">
              Press <Kbd>?</Kbd> anywhere for keyboard shortcuts.
            </p>
          </Panel>
        </Section>
        <Section title="Your data">
          <Panel>
            <EmptyState headingLevel={3} title="Nothing to manage yet">
              Bank keys, backups, exports and access for agents will be managed
              here. Your data stays on your own server.
            </EmptyState>
          </Panel>
        </Section>
      </div>
    </>
  );
}
