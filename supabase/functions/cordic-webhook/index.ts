import { timingSafeEqual } from "node:crypto";
import { createClient } from "npm:@supabase/supabase-js@2";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORDIC_SECRET = Deno.env.get("CORDIC_WEBHOOK_SECRET");
const encoder = new TextEncoder();

const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
const databaseKey = secretKeys
  ? JSON.parse(secretKeys)["super_secret"]
  : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, databaseKey);

type NotifyType = 101 | 102 | 107 | 108 | 110 | 112 | 114 | 151;

interface JobNotification {
  notifyType: NotifyType
  job: {
    jobID?: number;
    status?: string;
    pickupTime?: string;
    complete?: { jobDistance?: number; price?: number };
    cancel?: {reason?: string}
  }
}

function isFromCordic(header: string | null): boolean {
  if (!header || !CORDIC_SECRET) return false;
  const received = encoder.encode(header);
  const expected = encoder.encode(`Basic ${CORDIC_SECRET}`);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

Deno.serve(async (req) => {
  if (!isFromCordic(req.headers.get("authorization"))) {
    console.log("Rejected a request with a wrong or missing secret");
    return new Response("Unauthorized", { status: 401 });
  }

  let body: JobNotification;
  try {
    body = await req.json();
  } catch {
    console.log("Received something that wasn't valid JSON");
    return new Response("Invalid JSON", { status: 400 });
  }

  // Write it in the ledger before saying "ok"
  const { error } = await supabase.from("cordic_status_log").insert({
    notify_type: body.notifyType,
    job_id: body.job?.jobID ?? null,
    payload: body,
  });

  if (error) {
    console.error("Couldn't save to the ledger", error);
    return new Response("Error", { status: 500 });
  }

  EdgeRuntime.waitUntil(handleNotification(body))
  return new Response("ok");
});

async function handleNotification(n: JobNotification) {
  switch (n.notifyType) {
    case 101: console.log((`Job ${n.job.jobID} booked`)); break;
    case 112: console.log((`Job ${n.job.jobID} complete`)); break;
    case 114: console.log((`Job ${n.job.jobID} cancelled: ${n.job.cancel?.reason}`)); break;
    default: console.log((`Job ${n.job.jobID} event ${n.notifyType}`));
  }
}
