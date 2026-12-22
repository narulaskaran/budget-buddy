// Plaid Link: loaded only when it is opened, and only on Connections, whose
// headers are the only ones that let it in.
export interface LinkMetadata {
  institution: { institution_id: string; name: string } | null;
  accounts: { name: string; mask: string | null }[];
}
interface Handler {
  open: () => void;
  destroy: () => void;
}
interface Plaid {
  create: (options: {
    token: string;
    onSuccess: (publicToken: string, metadata: LinkMetadata) => void;
    onExit: (error: { display_message?: string | null } | null) => void;
  }) => Handler;
}
declare global {
  interface Window {
    Plaid?: Plaid;
  }
}

const SOURCE = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
let loading: Promise<Plaid> | undefined;

function load(): Promise<Plaid> {
  return (loading ??= new Promise<Plaid>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SOURCE;
    const fail = () => {
      loading = undefined;
      script.remove();
      reject(new Error("Plaid did not load."));
    };
    script.onload = () => (window.Plaid ? resolve(window.Plaid) : fail());
    script.onerror = fail;
    document.head.append(script);
  }));
}

export type LinkEnd =
  | { done: true; publicToken: string; metadata: LinkMetadata }
  | { done: false; message: string | null };

/** Opens Plaid's window and resolves once, when the person is through with it. */
export async function openLink(token: string): Promise<LinkEnd> {
  const plaid = await load();
  return new Promise((resolve) => {
    const finish = (end: LinkEnd) => {
      resolve(end);
      // Its frame is taken away after its own closing.
      setTimeout(() => handler.destroy(), 0);
    };
    const handler = plaid.create({
      token,
      onSuccess: (publicToken, metadata) =>
        finish({ done: true, publicToken, metadata }),
      onExit: (error) =>
        finish({ done: false, message: error?.display_message ?? null }),
    });
    handler.open();
  });
}
