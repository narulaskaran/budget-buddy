import { expect, test } from "vitest";
import { headers, withApp } from "./test-app.ts";

type Widget = { id: string; viewId: string; size: string };

function client() {
  const api = withApp();
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await api.app.request("/api/v1" + path, {
      method,
      headers:
        method === "GET"
          ? headers()
          : {
              ...headers({ origin: "http://localhost" }),
              "content-type": "application/json",
            },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const undo = (batchId: string) => call("POST", "/undo", { batchId });
  const all = async () => (await call("GET", "/dashboards")).body.items;
  const view = async (name: string) =>
    (
      await call("POST", "/views", {
        name,
        show: "figure",
        query: { measure: "spending", range: { last: 1, unit: "month" } },
      })
    ).body.view.id as string;
  return { ...api, call, undo, all, view };
}

test("widgets are added, moved, sized and taken off as one change each", async () => {
  const { call, undo, all, view } = client();
  const [a, b] = [await view("A"), await view("B")];
  const made = await call("POST", "/dashboards", { name: " Home " });
  expect(made).toMatchObject({
    status: 200,
    body: { dashboard: { name: "Home", widgets: [] } },
  });
  const path = `/dashboards/${made.body.dashboard.id}`;
  const put = async (widgets: Partial<Widget>[]) => {
    const { status, body } = await call("PATCH", path, { widgets });
    expect(status).toBe(200);
    return body as { batch: string; dashboard: { widgets: Widget[] } };
  };
  const first = await put([
    { viewId: a, size: "small" },
    { viewId: b, size: "large" },
    { viewId: a, size: "full" },
  ]);
  const [one, two, three] = first.dashboard.widgets as [Widget, Widget, Widget];
  expect([one, two, three].map((w) => w.size)).toEqual([
    "small",
    "large",
    "full",
  ]);

  const second = await put([
    three,
    { ...one, size: "medium" },
    { viewId: b, size: "small" },
  ]);
  expect(second.dashboard.widgets).toMatchObject([
    three,
    { ...one, size: "medium" },
    { viewId: b, size: "small" },
  ]);
  expect((await undo(second.batch)).body.skipped).toEqual([]);
  expect((await all())[0].widgets).toEqual([one, two, three]);

  // Someone else's widget, one twice, an unknown view, a size nobody has.
  for (const widgets of [
    [{ ...one, id: "00000000-0000-7000-8000-000000000000" }],
    [one, one],
    [{ viewId: "gone", size: "small" }],
    [{ viewId: a, size: "huge" }],
    Array.from({ length: 25 }, () => ({ viewId: a, size: "small" })),
  ])
    expect((await call("PATCH", path, { widgets })).status).toBe(400);
  expect((await call("PATCH", path, { name: " " })).status).toBe(400);
  expect((await all())[0].widgets).toEqual([one, two, three]);
});

test("deleting a view takes it off dashboards, and one Undo brings all back", async () => {
  const { call, undo, all, view } = client();
  const [a, b] = [await view("A"), await view("B")];
  for (const name of ["One", "Two"])
    await call("POST", "/dashboards", {
      name,
      widgets: [
        { viewId: a, size: "small" },
        { viewId: b, size: "small" },
      ],
    });
  const before = await all();
  const { body } = await call("DELETE", `/views/${a}`);
  expect(
    (await all()).map((d: { widgets: Widget[] }) =>
      d.widgets.map((w) => w.viewId),
    ),
  ).toEqual([[b], [b]]);
  await undo(body.batch);
  expect(await all()).toEqual(before);

  // A dashboard goes with its arrangement; the views stay.
  const gone = await call("DELETE", `/dashboards/${before[0].id}`);
  expect(await all()).toEqual([before[1]]);
  expect((await call("GET", "/views")).body.items).toHaveLength(2);
  expect((await call("DELETE", `/dashboards/${before[0].id}`)).status).toBe(
    404,
  );
  await undo(gone.body.batch);
  expect(await all()).toEqual(before);
});

test("the starter can be made again, with views that work", async () => {
  const { call, undo, all } = client();
  expect(await all()).toEqual([]);
  const made = await call("POST", "/dashboards", { starter: true });
  expect(made.status).toBe(200);
  const views = (await call("GET", "/views")).body.items as {
    id: string;
    query: object;
  }[];
  expect(views).toHaveLength(7);
  expect(
    new Set(made.body.dashboard.widgets.map((w: Widget) => w.viewId)),
  ).toEqual(new Set(views.map((v) => v.id)));
  for (const { query } of views)
    expect(
      (await call("POST", "/analytics", { kind: "query", ...query })).status,
    ).toBe(200);
  await call("POST", "/dashboards", { starter: true });
  expect(await all()).toHaveLength(2);
  await undo(made.body.batch);
  expect(await all()).toHaveLength(1);
  expect((await call("GET", "/views")).body.items).toHaveLength(7);
});
