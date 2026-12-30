import "server-only";
import { isIP } from "node:net";
import { callbacksEnabled, productionCallbackUrl, productionSeller } from "./account";

import { enebaGraphQL } from "@/src/lib/eneba/client";

type CallbackType =
  | "DECLARED_STOCK_RESERVATION"
  | "DECLARED_STOCK_PROVISION"
  | "DECLARED_STOCK_CANCELLATION";

const REGISTER_CALLBACK = `
  mutation RegisterCallback($input: P_API_RegisterCallbackInput!) {
    P_registerCallback(input: $input) {
      success
    }
  }
`;

export async function registerEnebaCallback(
  type: CallbackType,
  url: string,
) {
  const production = process.env.ENEBA_ENV === "production";
  if (!callbacksEnabled()) throw new Error("Registration disabled");
  if (production) {
    productionSeller();
    if (process.env.ENEBA_PROD_OPERATION !== "register" ||
        url !== productionCallbackUrl()) {
      throw new Error("Registration disabled");
    }
  }

  const authorization = process.env.ENEBA_CALLBACK_TOKEN;
  const parsedUrl = new URL(url);

  if (
    parsedUrl.protocol !== "https:" ||
    isIP(parsedUrl.hostname.replace(/^\[|\]$/g, "")) ||
    parsedUrl.username || parsedUrl.password ||
    parsedUrl.href.length > 1024 ||
    parsedUrl.search ||
    parsedUrl.hash ||
    !parsedUrl.hostname
  ) {
    throw new Error("Invalid callback URL");
  }

  const response = await enebaGraphQL<{
    P_registerCallback: { success: boolean };
  }>(REGISTER_CALLBACK, {
    input: {
      type,
      url,
      authorization,
    },
  });

  if (!response.P_registerCallback.success) {
    throw new Error(`Failed to register ${type}`);
  }

  return { success: true, type };
}
