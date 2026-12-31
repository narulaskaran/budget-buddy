import { ActivitySection } from "@/components/activity";
import { AgentsSection } from "@/components/agents";
import { BackupsSection } from "@/components/backups";
import { ExportsSection } from "@/components/exports";
import { ThemeSelector } from "@/shell/theme-menu";
import { LearningSection } from "@/components/learning";
import { SpendingAverage } from "@/components/spending-average";
import { StartDateSection } from "@/components/start-date";
import { WebhookSection } from "@/components/webhook";

import { Kbd } from "@/components/ui/kbd";
import { Section } from "@/components/ui/panel";
import { PageColumn, PageHeader } from "@/shell/page-header";
import { useThemeChoice } from "@/theme/theme";

export function SettingsScreen() {
  const choice = useThemeChoice();
  return (
    <PageColumn narrow>
      <PageHeader title="Settings" />
      <div className="flex flex-col gap-8">
        <Section title="Appearance">
          <div className="flex flex-col gap-3 border-b border-line pb-6">
            <ThemeSelector />
            <p className="text-small text-ink-3">
              {choice === "system"
                ? "Follows this device, day and night."
                : `Always ${choice} on this device.`}
            </p>
            <p className="text-small text-ink-3 pointer-coarse:hidden">
              Press <Kbd>?</Kbd> anywhere for keyboard shortcuts.
            </p>
          </div>
        </Section>
        <StartDateSection />
        <LearningSection />
        <SpendingAverage />
        <Section title="Backups" aside="A copy every day, on your own server.">
          <BackupsSection />
        </Section>
        <Section title="Agents" aside="Let an assistant answer for you.">
          <AgentsSection />
        </Section>
        <WebhookSection />
        <ActivitySection />
        <Section title="Exports">
          <ExportsSection />
        </Section>
      </div>
    </PageColumn>
  );
}
