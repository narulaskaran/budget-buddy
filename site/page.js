const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

// The coins. Without WebGL, or with reduced motion, each section shows a still.
let coins = null;
let session = null;
let day = 7;
function spending() {
  return $$("[data-spend][aria-pressed='true']").reduce(
    (sum, b) => sum + Number(b.dataset.spend),
    0,
  );
}
function configure() {
  session?.abort();
  coins = null;
  if (reduced.matches || !window.THREE) {
    document.documentElement.classList.remove("coins-on");
    return;
  }
  session = new AbortController();
  try {
    coins = window.startCoins($("#coins"), session.signal);
    coins.choose(day);
    coins.spend(spending());
  } catch (error) {
    console.error(error);
    session.abort();
    document.documentElement.classList.remove("coins-on");
  }
}
$("#coins").addEventListener("webglcontextlost", () => session?.abort());
reduced.addEventListener("change", () => location.reload());
configure();

// Spend some of the month.
const dollars = (cents) =>
  "$" +
  (cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
const shown = { spent: 274650, free: 129400 };
let counting = 0;
function count() {
  cancelAnimationFrame(counting);
  const extra = spending() * 100;
  const goal = { spent: 274650 + extra, free: 129400 - extra };
  const from = { ...shown };
  const start = performance.now();
  const length = reduced.matches ? 1 : 900;
  const tick = () => {
    const p = Math.min(1, (performance.now() - start) / length);
    for (const key of ["spent", "free"])
      shown[key] =
        p === 1
          ? goal[key]
          : Math.round((from[key] + (goal[key] - from[key]) * p) / 100) * 100;
    $("#spent").textContent = dollars(shown.spent);
    $("#free").textContent = dollars(shown.free);
    $("#daily").textContent = "$" + Math.floor(shown.free / 1400);
    if (p < 1) counting = requestAnimationFrame(tick);
  };
  tick();
}
for (const button of $$("[data-spend]"))
  button.onclick = () => {
    button.ariaPressed = String(button.ariaPressed !== "true");
    coins?.spend(spending());
    count();
  };

const press = (buttons, chosen) =>
  buttons.forEach((b) => (b.ariaPressed = String(b === chosen)));
const arrive = (element) => {
  if (!reduced.matches)
    element.animate(
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
};

// Screens of the app.
const captions = {
  overview: "What’s free to spend, and whether you’re ahead of pace.",
  transactions:
    "Every purchase gets a category. Correct one and Budget Buddy learns, on your own computer.",
  budgets: "The budgets that need a look come first.",
  "cash-flow": "Where the money came from, and where it went.",
};
const tabs = $$("[role=tab]");
function show(tab) {
  const name = tab.id.slice(4);
  for (const other of tabs) {
    other.ariaSelected = String(other === tab);
    other.tabIndex = other === tab ? 0 : -1;
  }
  const title = tab.textContent.trim();
  $("#screen").setAttribute("aria-labelledby", tab.id);
  $(".desk").src = `img/${name}.webp`;
  $(".desk").alt = `The ${title} screen on a computer, with demo data`;
  $(".hand").src = `img/${name}-phone.webp`;
  $("#caption").textContent = captions[name];
  arrive($("#caption"));
}
tabs.forEach((tab, i) => {
  tab.onclick = () => show(tab);
  tab.onpointerenter = () => {
    for (const end of ["", "-phone"])
      new Image().src = `img/${tab.id.slice(4)}${end}.webp`;
  };
  tab.onkeydown = (event) => {
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const next = tabs[(i + move + tabs.length) % tabs.length];
    next.focus();
    show(next);
  };
});

// Bills light up their stack on the calendar.
const bills = $$("[data-day]");
function choose(button) {
  day = Number(button.dataset.day);
  press(bills, button);
  const label = document.createElement("span");
  label.textContent = `${button.dataset.name}, March ${day}`;
  $("[data-tag]").replaceChildren(label);
  coins?.choose(day);
}
for (const button of bills) button.onclick = () => choose(button);
choose($("[data-day='7']"));

// Answers an agent gives about the demo month. Nothing here calls an agent.
const answers = [
  {
    question: "Which bills went up this past year?",
    answer: "Four of them, by $124.50 a month in all.",
    rows: [
      ["Rent", "+$110.00"],
      ["Internet", "+$7.00"],
      ["Gym", "+$5.00"],
      ["Film streaming", "+$2.50"],
    ],
  },
  {
    question: "How’s my month going?",
    answer: "You’re on track, with $341.28 less spent than an even pace.",
    rows: [
      ["Free to spend", "$1,294.00"],
      ["Each day until April", "$92.00"],
      ["Restaurants, over by", "$11.98"],
    ],
  },
  {
    question: "What’s still due in March?",
    answer: "Just one bill. Your next paycheck is expected on March 31.",
    rows: [["Renters insurance, March 20", "$17.50"]],
  },
];
const asks = $$("[data-ask]");
for (const button of asks)
  button.onclick = () => {
    press(asks, button);
    const { question, answer, rows } = answers[button.dataset.ask];
    $("#question").textContent = question;
    $("#answer p").textContent = answer;
    $("#answer dl").replaceChildren(
      ...rows.map(([name, value]) => {
        const row = document.createElement("div");
        const term = document.createElement("dt");
        const detail = document.createElement("dd");
        term.textContent = name;
        detail.textContent = value;
        row.append(term, detail);
        return row;
      }),
    );
    arrive($("#question"));
    arrive($("#answer"));
  };

$("#copy").onclick = async () => {
  let done = true;
  try {
    await navigator.clipboard.writeText($("#commands").textContent);
  } catch {
    getSelection().selectAllChildren($("#commands"));
    done = false;
  }
  $("#copy").textContent = done ? "Copied" : "Press Ctrl C";
  setTimeout(() => ($("#copy").textContent = "Copy"), 1800);
};

// The corner arrow goes down a section at a time, and back up from the last.
const sections = $$("section");
const step = $("#step");
function steer() {
  const atEnd =
    scrollY + innerHeight >= document.documentElement.scrollHeight - 4;
  const here = atEnd
    ? sections.length - 1
    : sections.findLastIndex(
        (s) => s.getBoundingClientRect().top <= innerHeight * 0.4,
      );
  const next = sections[here + 1];
  step.hash = (next ?? sections[0]).id;
  step.ariaLabel = next ? "Next section" : "Back to top";
  step.classList.toggle("up", !next);
}
addEventListener("scroll", steer, { passive: true });
addEventListener("resize", steer);
steer();
