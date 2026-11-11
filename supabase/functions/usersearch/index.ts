import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

export default {
  fetch: withSupabase({ auth: ["user"] }, async (req, ctx) => {
    if (req.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Wrong Method' }), {
        status: 500,
        headers: { "Content-type": "application/json" }
      })
    }

    try {
      const p_user_id = ctx.userClaims?.id;
      const payload = await req.json();
      const loginID = payload.cordic_login_id;
      const loginType = payload.loginType === 'account';

      if (!loginType) {
        throw new Error("This account type isnt valid")
      }

      // look up cordic_login_id from row, revealing account type for routing
      const { data: qeuryLoginID, error: qeuryLoginID_error } = await ctx.supabase
        .from('cordic_logins')
        .select()
        .eq('id', loginID)
        .single();



      if (qeuryLoginID_error) {
        console.log("Query Login Row Failed")
        return new Response(JSON.stringify({ error: 'Query Login Row Failed', error_details: qeuryLoginID_error }), {
          status: 200,
          headers: { "Content-Type": "applicaiton/json" }
        })
      }


      console.log("Query Login: ", qeuryLoginID);
      console.log('user id: ', p_user_id);
      console.log('cordic_login_id: ', loginID);


      const { data: accountMint, error: accountMint_error } = await ctx.supabase.functions.invoke('corporate-minter', {
        body: { user_id: p_user_id, cordic_login_id: loginID }
      })
      if (accountMint_error) {
        //should retry but error for now
        console.log("Unable to mint account token: ", accountMint_error);
        throw new Error("Unable to mint account token: " + accountMint_error)
      }
      const token = accountMint?.token;


      const url = 'https://www.parkercorporate.co.uk/UserMgmt/iospassengerApp?usersearch'
      const searchBody = {
        "type": "canBookJobsFor",
        "newSearch": true,
        "name": "",
        "groupID": 0,
        "includeSelf": false,
        "pageSize": 25,
        "pageNumber": 1
      }

      const uSearchRes = await fetch(url, {
        method: 'POST',
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify(searchBody)
      })

      const uSearchResult = await uSearchRes.json()


      return new Response(JSON.stringify({ ok: true, details: uSearchResult }), {
        status: 200,
        headers: {"Content-Type": "application/json"}
      })
    } catch (err) {
      console.log("Caught User Search Error", err);
      return new Response(JSON.stringify({ ok: false, error: err.message }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    }
  }),
};

/* To invoke locally:

  1. Run `supabase start` (see: https://supabase.com/docs/reference/cli/supabase-start)
  2. Make an HTTP request:

  curl -i --location --request POST 'http://127.0.0.1:54321/functions/v1/usersearch' \
    --header 'apiKey: sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH' \
    --data '{"name":"Functions"}'

*/
