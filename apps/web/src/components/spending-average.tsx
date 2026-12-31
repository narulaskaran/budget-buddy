import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { Panel, Section } from "./ui/panel";
import { SegmentedControl } from "./ui/segmented-control";

const key = ["spending-average"];
export function SpendingAverage() {
  const client = useQueryClient();
  const changes = useChanges();
  const { data } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      unwrap(api.GET("/api/v1/spending-average", { signal })),
  });
  if (!data) return null;
  return (
    <Section title="Spending average">
      <Panel className="flex flex-col gap-3 p-4 md:p-6">
        <SegmentedControl
          label="Spending average"
          className="w-full sm:w-fit"
          value={String(data.months)}
          options={["3", "6", "12"].map((value) => ({
            value,
            label: value + " months",
          }))}
          onChange={(value) => {
            if (changes.pending) return;
            const months = Number(value);
            void changes.run({
              title: `Using a ${months}-month average`,
              apply: () => {
                client.setQueryData(key, { months });
                return () => client.setQueryData(key, data);
              },
              send: () =>
                unwrap(
                  api.PATCH("/api/v1/spending-average", { body: { months } }),
                ),
            });
          }}
        />
        <p className="text-small text-ink-3">
          For months without a budget, compare total spending, including bills,
          with the previous {data.months} complete months. If you have less
          history, we’ll use the full months available.
        </p>
      </Panel>
    </Section>
  );
}
