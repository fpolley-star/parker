// Setup type definitions for built-in Supabase Runtime APIs
import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

// The fields a user is allowed to edit
type Target = "phone" | "email" | "name";
const validTargets: Target[] = ["phone", "email", "name"];

const CORDIC_URL = "https://www.parkercorporate.co.uk/smartserver/SmartSrvISAPI.dll";

// Send a JSON response. Status defaults to 200 because Wized only shows the body on a 200
function respond(body: Record<string, any>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function toE164UK(raw: string): string {
  let p = String(raw || "").replace(/[\s\-()]/g, "");
  if (p.startsWith("+")) p = p.slice(1);
  if (p.startsWith("00")) p = p.slice(2);
  if (p.startsWith("0")) p = "44" + p.slice(1);
  return p;
}

// Throw a readable error if a Cordic register call failed
function checkCordicResult(result: any, context: string) {
  if (
    result.error === "" ||
    result.error ||
    result.errorCode ||
    result.registerError !== 1
  ) {
    let codeMsg = JSON.stringify(result);
    if (result.errorCode === 26) codeMsg = "Invalid Request";
    if (result.registerError === 11) codeMsg = "Invalid login password";
    if (result.registerError === 9) codeMsg = "Invalid user details";
    if (result.registerError === 10 || result.registerError === 13) {
      codeMsg = "User edits temporarily locked: " + result.lockedMins;
    }
    throw new Error(context + ": Code: " + (result.errorCode || result.registerError) + " " + codeMsg);
  }
}

// Log in to Cordic as the user, returns the user's Cordic JWT
async function getCordicUserToken(email: string, password: string) {
  const cordic_hello_request_body = {
    "verbVersion": "1.0",
    "virtualDirectory": "Consumer"
  };

  // say hello to get a temporary token
  const taurusHello = await fetch(`${CORDIC_URL}?taurushello`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cordic_hello_request_body)
  });
  const taurusHelloResult = await taurusHello.json();

  if (!taurusHelloResult.jwt) {
    throw new Error("Failed to say hello to Cordic");
  }

  const cordic_login_request_body = {
    "phase": 4,
    "verbVersion": "1.1",
    "app": "com.cordic.webbooker",
    "appVersion": "1.0.0",
    "email": email,
    "password": password
  };

  // log in as the user
  const authCordicUser = await fetch(`${CORDIC_URL}?register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${taurusHelloResult.jwt}`,
    },
    body: JSON.stringify(cordic_login_request_body)
  });
  const authCordicUserResult = await authCordicUser.json();

  checkCordicResult(authCordicUserResult, "Invalid login credentials1");

  return authCordicUserResult.jwt;
}

async function getParkerCred() {
  const getParkerCred_body = {
    "verbVersion": "1.0",
    "clientGUID": Deno.env.get("CORDIC_CLIENT_GUID"),
    "password": Deno.env.get("CORDIC_PASSWORD"),
    "appVersion": "1.0"
  };

  const parkerRes = await fetch(`${CORDIC_URL}?taurushello`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(getParkerCred_body)
  });
  const parkerResult = await parkerRes.json();

  if (parkerResult.errorCode || !parkerResult.jwt) {
    throw new Error("Failed to get a Parker credential");
  }

  return parkerResult.jwt;
}

// Update one field (phone, email or name) on the user's Cordic account
async function updateCordic(userJWT: string, target: Target, value: string) {
  const cordic_edit_request_body = {
    "phase": 3,
    "verbVersion": "1.1",
    "app": "com.cordic.webbooker",
    "appVersion": "1.0.0",
    [target]: value
  };

  const updateCordicUser = await fetch(`${CORDIC_URL}?register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${userJWT}`,
    },
    body: JSON.stringify(cordic_edit_request_body)
  });
  const updateCordicUserResult = await updateCordicUser.json();

  checkCordicResult(updateCordicUserResult, "Unable to update user");

  return updateCordicUserResult;
}

// MAIN BODY
export default {
  fetch: withSupabase({ auth: ["user"] }, async (req, ctx) => {
    const { supabase, supabaseAdmin } = ctx;

    if (req.method !== "POST") {
      return respond({ ok: false, error: "Method not allowed" }, 405);
    }

    try {
      const userAuthHeader = req.headers.get("Authorization") ?? "";
      const payload = await req.json();
      const p_user_id = ctx.userClaims?.id ?? ctx.jwtClaims?.sub;

      // current user details
      // read the user's current email from the database, not from the token
      const { data: userData, error: userData_error } = await supabaseAdmin.auth.admin.getUserById(p_user_id);

      if (userData_error || !userData.user?.email) {
        throw new Error("Could not load the current user");
      }

      const currentEmail = userData.user.email;
      const password = payload.password;

      // what the user wants to change
      const phase = Number(payload.phase);
      const token = payload.token;
      const email = payload.email;
      const phone = toE164UK(payload.phone);
      const name = String(payload.name || "").trim();

      // ---- CHECK THE REQUEST IS VALID BEFORE DOING ANYTHING ----
      if (!currentEmail) throw new Error("No email found for the logged in user");
      if (!password) throw new Error("No password provided");

      if (!validTargets.includes(payload.target)) {
        throw new Error("Invalid target: " + payload.target);
      }
      const target: Target = payload.target;

      const values: Record<Target, string> = {
        email: email || "",
        phone: phone || "",
        name: name || ""
      };
      const newValue = values[target];

      if (!newValue) {
        throw new Error("No new " + target + " provided");
      }

      // confirm user has access ot cordic first 
      const userJWT = await getCordicUserToken(currentEmail, password);

      // ---- NAME: no verification code needed, update cordic then supabase and return ----
      if (target === "name") {
        // cordic first, so if it fails supabase is left untouched
        await updateCordic(userJWT, target, newValue);

        const { data: updateNameRes, error: updateNameRes_error } = await supabaseAdmin
          .from('profiles')
          .update({ full_name: newValue })
          .eq('id', p_user_id)
          .select('id');

        if (updateNameRes_error) {
          console.log("Update name error: ", updateNameRes_error);
          throw new Error("Faild to update name: " + updateNameRes_error.message);
        }
        if (!updateNameRes?.length) {
          throw new Error("No profile found to update");
        }

        return respond({ ok: true, Details: "Name successfully updated" });
      }

      // ---- PHONE / EMAIL ONLY FROM HERE ----
      if (phase !== 0 && phase !== 1) {
        throw new Error("Invalid phase: " + payload.phase);
      }
      if (phase === 1 && !token) {
        throw new Error("No verification code provided");
      }

      const parkerJWT = await getParkerCred();

      // ---- CHECK NO OTHER CORDIC USER HAS THIS EMAIL / PHONE ----
      const testUserBody = {
        verbVersion: "1.0",
        [target]: newValue,
      };

      const testUserDetails = await fetch(`${CORDIC_URL}?getuserid`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${parkerJWT}`
        },
        body: JSON.stringify(testUserBody)
      });
      const testUserDetailsResult = await testUserDetails.json();

      if (testUserDetailsResult.errorCode === 29) {
        console.log("No Cordic user found with this " + target + ", allowing change");
      } else if (testUserDetailsResult.userID) {
        throw new Error("This " + target + " is already linked to a user");
      } else if (testUserDetailsResult.errorCode) {
        throw new Error("Cordic " + target + " check failed: " + JSON.stringify(testUserDetailsResult));
      } else {
        throw new Error("Cordic " + target + " check returned something unexpected: " + JSON.stringify(testUserDetailsResult));
      }

      // Check the email is free in supabase
      if (target === "email") {
        const { data: authCheck, error: authCheck_error } = await supabaseAdmin.rpc("get_auth_user_by_email", { p_email: email });

        if (authCheck_error) {
          throw new Error("Email check failed: " + authCheck_error.message);
        }

        // ignore the caller's own account
        if (authCheck?.length && authCheck[0].id !== p_user_id) {
          throw new Error("This email is already linked to a user");
        }
      }
      // Check the phone is free in supabase
      if (target === "phone") {
        const { data: phoneCheck, error: phoneCheck_error } = await supabaseAdmin.rpc("check_phone_in_use", { p_phone: phone, p_user_id: p_user_id });

        if (phoneCheck_error) {
          throw new Error("Phone check failed: " + phoneCheck_error.message);
        }

        if (phoneCheck?.length) {
          throw new Error("This phone is already linked to a user");
        }
      }

      // use supabase to send a verifcaiton code to the users email or phone 
      if (phase === 0) {
        const changeRes = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "Authorization": userAuthHeader,
            "apikey": Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "",
          },
          body: JSON.stringify({ [target]: newValue })
        });
        const changeResult = await changeRes.json();

        if (!changeRes.ok) {
          throw new Error(changeResult.msg || changeResult.message || JSON.stringify(changeResult));
        }

        return respond({ ok: true, Details: changeResult });
      }

      // phase 1 or treated like anyhting not pahse 0 currently
      // verify the phone, if not the phone then it goes to verify email
      const { data: otpVerify, error: otpVerify_error } = target === "phone"
        ? await supabase.auth.verifyOtp({ phone: phone, token, type: "phone_change" })
        : await supabase.auth.verifyOtp({ email: email, token, type: "email_change" });

      if (otpVerify_error) {
        throw new Error(otpVerify_error.message);
      }

      if (otpVerify?.user?.id !== p_user_id) {
        throw new Error("OTP does not belong to this user");
      }

      // Supabase has been updated through the verify token, so now update cordic
      await updateCordic(userJWT, target, newValue);

/*
      const { data: dbgRows } = await supabaseAdmin
      .from('cordic_logins')
      .select('id, username, type')
      .eq('username', currentEmail)

      console.log("debug rows: ", dbgRows, JSON.stringify(currentEmail))
*/
      // Update cordic_logins table so future cordic token minters are referencing the new email
      if (target === 'email') {
      const {data: updateCLogin, error: updateCLogin_error} = await supabaseAdmin
      .from('cordic_logins')
      .update({username: newValue})
      .eq('username', currentEmail)
      .eq('type', 'personal')
      .select('id')

        if (updateCLogin_error) {
          throw new Error("Failed to update cordic login: " + updateCLogin_error.message);
        }
        if (!updateCLogin?.length) {
          console.log("No cordic_logins row found for " + currentEmail);
        }

        console.log("updated cordic login row: ", updateCLogin)
      }


      return respond({ ok: true, Details: otpVerify.user });

    } catch (err) {
      console.log("Caught edit error: ", err);
      const message = err instanceof Error ? err.message : String(err);
      return respond({ ok: false, error: "Caught edit error", details: message });
    }
  })
};