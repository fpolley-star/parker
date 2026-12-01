import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "npm:@supabase/server@^1";

const CORDIC_URL = Deno.env.get("CORDIC_URL") ??
  "https://www.parkercorporate.co.uk/smartserver/SmartSrvISAPI.dll";

async function getParkerCred() {
  const getParkerCredBody = {
    verbVersion: "1.0",
    clientGUID: Deno.env.get("CORDIC_CLIENT_GUID"),
    password: Deno.env.get("CORDIC_PASSWORD"),
    appVersion: "1.0",
  };

  const parkerRes = await fetch(`${CORDIC_URL}?taurushello`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(getParkerCredBody),
  });
  const parkerResult = await parkerRes.json();

  if (parkerResult.errorCode || !parkerResult.jwt) {
    throw new Error("Failed to get a Parker credential");
  }

  return parkerResult.jwt;
}

export default {
  fetch: withSupabase({ auth: ["user", "secret:super_secret"] }, async (req, ctx) => {
    // ctx.userClaims = { id, email, role, ... }
    const isUser = ctx.authMode === "user";
    const db = isUser ? ctx.supabase : ctx.supabaseAdmin;

    const { loginID, jobID, reason } = await req.json().catch(() => ({}));

    const p_user_id = isUser ? ctx.userClaims?.id : "";

    // add in the ability to cancel multiple bookings
    // looping over jobIDs to cancel a return journey

    console.log("____________________________________");
    console.log("jobID :", jobID);

    const { data: queryLogin, error: queryLogin_error } = await ctx.supabaseAdmin
      .from("cordic_logins")
      .select()
      .eq("id", loginID)
      .single();

    if (queryLogin_error) {
      console.log("Failed to read login: ", queryLogin_error);
      return new Response(
        JSON.stringify({ error: queryLogin_error, msg: "Failed to read login" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }

    console.log("Login Read, Type :", queryLogin.type);

    const tokenType = queryLogin.type;

    let token;

    if (isUser) {
      if (tokenType === "personal") {
        const { data: personalMint, error: personalMint_error } =
          await ctx.supabaseAdmin.functions.invoke("personal-minter", {
            body: { cordic_login_id: loginID, user_id: p_user_id },
          });

        if (personalMint_error) {
          console.log("Unable to mint personal token: ", personalMint_error);
          return new Response(
            JSON.stringify({ error: "Unable to mint personal token", details: personalMint_error }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }

        token = personalMint?.token;
        console.log("Personal Token: ", token);
      } else {
        const { data: accountMint, error: accountMint_error } =
          await ctx.supabase.functions.invoke("corporate-minter", {
            body: { user_id: p_user_id, cordic_login_id: loginID },
          });

        if (accountMint_error) {
          //should retry but error for now
          console.log("Unable to mint account token: ", accountMint_error);
          return new Response(
            JSON.stringify({ error: "Unable to mint account token", details: accountMint_error }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        console.log("Account Mint: ", accountMint);
        token = accountMint?.token;
      }
    } else {
      try {
        token = await getParkerCred();
      } catch (e) {
        console.log("Unable to get Parker cred: ", e);
        return Response.json(
          { error: "Unable to get Parker credential", details: String(e) },
          { status: 500 },
        );
      }
    }

    if (!token) {
      return Response.json({ error: "No token available" }, { status: 500 });
    }

    const cancelJobBody = {
      "version": "1.0.0",
      "job": jobID,
      "reason": reason ?? "Passenger Cancelled",
    };

    const cancelJob = await fetch(`${CORDIC_URL}?cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`,
      },
      body: JSON.stringify(cancelJobBody),
    });

    const cancelJobResult = await cancelJob.json();

    if (!cancelJob.ok || cancelJobResult.errorCode) {
      console.log("Cancel failed: ", cancelJobResult);
      return Response.json(
        { ok: false, error: "Cancel failed", cancelJobResult },
        { status: 502 },
      );
    }

    return Response.json({ ok: true, cancelJobResult }, { status: 200 });
  }),
};