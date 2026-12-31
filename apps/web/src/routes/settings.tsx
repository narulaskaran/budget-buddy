import { ActivitySection } from "@/components/activity";
import { AgentsSection } from "@/components/agents";
import { BackupsSection } from "@/components/backups";
import { ExportsSection } from "@/components/exports";
import { MoonIcon, SunIcon, SystemIcon } from "@/components/icons";
import { LearningSection } from "@/components/learning";
import { SpendingAverage } from "@/components/spending-average";
import { StartDateSection } from "@/components/start-date";
import { WebhookSection } from "@/components/webhook";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Kbd } from "@/components/ui/kbd";
import { Panel, Section } from "@/components/ui/panel";
import { PageHeader } from "@/shell/page-header";
import { setTheme, useThemeChoice } from "@/theme/theme";

export function SettingsScreen() {
  const choice = useThemeChoice();
  return (
    <>
      <PageHeader title="Settings" />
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
        <SpendingAverage />
        <StartDateSection />
        <LearningSection />
        <Section title="Backups" aside="A copy every day, on your own server.">
          <BackupsSection />
        </Section>
        <Section title="Agents" aside="Let an assistant answer for you.">
          <AgentsSection />
        </Section>
        <WebhookSection />
        <ActivitySection />
        <Section title="Exports" aside="Your data, in files you can open.">
          <ExportsSection />
        </Section>
      </div>
    </>
  );
}
