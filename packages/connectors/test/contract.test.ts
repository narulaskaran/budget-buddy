import { connectorContract } from "../contract.ts";
import { mockBank } from "../src/index.ts";
import { TODAY } from "./helpers.ts";

connectorContract(async () => {
  const bank = mockBank({ today: TODAY, seed: 42 });
  return {
    connector: bank.connector,
    publicToken: bank.completeLink().publicToken,
    today: TODAY,
  };
});
