import { createClient } from "jsr:@supabase/supabase-js@2";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" }
    })
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const supabaseSecret = createClient(
    Deno.env.get("SUPABASE_URL")!,
    JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")!)["super_secret"],
  );

  const payload = await req.json()
  const record = payload.record;
  const record_id = record.id;

  try {

    console.log('_______________________');
    console.log('_______________________');


    const p_user_id = record.user_id;
    const loginID = record.cordic_login_id


    // look up cordic_login_id from row, revealing account type for routing
    const { data: qeuryLoginID, error: qeuryLoginID_error } = await supabase
      .from('cordic_logins')
      .select()
      .eq('id', loginID)
      .single();

    if (qeuryLoginID_error) {
      console.log("Query Login Row Failed", qeuryLoginID_error)
      throw new Error("QL: " + qeuryLoginID_error.message);
    }


    const bookingType = qeuryLoginID.type || null;
    console.log("Query Login: ", qeuryLoginID);
    console.log('user id: ', p_user_id);
    console.log('cordic_login_id: ', loginID);

    let token;
    let bookingCapabilities;
    // guest details
    const for_guest = record.for_guest;
    const guestDetails = record.pax_list?.find(pax => pax.lead === true) || record.pax_list?.[0] || null;
    const guestAccUser = guestDetails?.isAccUser

    if (bookingType === "account") {
      const { data: accountMint, error: accountMint_error } = await supabase.functions.invoke('corporate-minter', {
        body: { user_id: p_user_id, cordic_login_id: loginID }
      })

      if (accountMint_error) {
        //should retry but error for now
        console.log("Unable to mint account token: ", accountMint_error);
        throw new Error("A_MT: " + accountMint_error.message);
      }
      console.log('Account Mint: ', accountMint);
      token = accountMint?.token;
      bookingCapabilities = accountMint?.bookingCapabilities;
      console.log("BK Booker: ", bookingCapabilities)


      if (for_guest && guestAccUser) {
        const accUserBody = {
          accUserID: guestDetails.user_id,
          bookingCapabilities: true,
          permissions: false,
          userGroup: false
        };
        const guestAccUserBCRes = await fetch('https://www.parkercorporate.co.uk/UserMgmt/iospassengerApp?getuserdetails', {
          method: 'POST',
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`
          },
          body: JSON.stringify(accUserBody)
        })
        const guestAccUserBCResult = await guestAccUserBCRes.json()

        if (!guestAccUserBCRes.ok || guestAccUserBCResult.errorCode) {
          console.log("Failed to get guest acc user BK: ", guestAccUserBCResult)
          throw new Error("Failed to get guest acc user BK: ", guestAccUserBCResult)
        }

        bookingCapabilities = guestAccUserBCResult.bookingCapabilities
        console.log("Booked for guest: ", guestAccUser)
        console.log("BK booker for: ", bookingCapabilities)
      };

    } else {

      const { data: personalMint, error: personalMint_error } = await supabase.functions.invoke('personal-minter', {
        body: { cordic_login_id: loginID, user_id: p_user_id },
      })


      if (personalMint_error) {
        console.log("Unable to mint personal token: ", personalMint_error);
        throw new Error("P_MT: " + personalMint_error.message);
      }
      token = personalMint?.token;
      console.log("Personal Token: ", token);

    }


    // should apply a retry mechanism here if token is not returned, but for now error
    if (!token) {
      console.log("No token returned from minter function");
      throw new Error("No token returned from minter function");
    }

    console.log("isoTime: ", record.booked_for)
    // booking details
    const full_name = record.full_name;
    const phone = record.phone;
    const email = record.email;
    let notes = record.note;
    const vehicleType = record.vehicletype;
    const status = record.status;
    const created_at = record.created_at;
    const booked_for = record.booked_for;
    const pickup = record.pickup;
    const dropoff = record.dropoff;
    const via = record.via;
    const p_cordic_login_id = record.cordic_login_id;
    const payment = record.payment;
    const cancelJobId = record.cancel_job_id;


    const cardObj = record.card_token
    let card = null;

    console.log("card obj: ", cardObj);

    if (cardObj) {
      let cardType = 0;
      if (cardObj.type === 'apple_pay') cardType = 1;
      if (cardObj.type === 'google_pay') cardType = 2;

      card = {
        cardType: cardType,
        token: cardObj.id,
        pan: `${cardObj.card.last4}`,
        expiry: `${cardObj.card.exp_month}/${String(cardObj.card.exp_year).slice(2)}`,
        name: cardObj.billing_details.name,
        mit: true,
        session: undefined
      }
    }



    let paxListNote = '';
    (record.pax_list || []).forEach(pax => {
      const title = pax.title ? `${pax.title}. ` : ''
      const paxString = `Name: ${title}${pax.first_name || ''} ${pax.last_name || ''} \n`;
      paxListNote = paxListNote + paxString;
    })
    let paxListMemo = '';
    (record.pax_list || []).forEach(pax => {
      const title = pax.title ? `${pax.title}. ` : ''; 
      const paxString = `Name: ${title}${pax.first_name || ''} ${pax.last_name || ''} \nEmail: ${pax.email || ''} \nPhone: ${pax.phone || ''}\n\n`;
      paxListMemo = paxListMemo + paxString;
    })

    let cancelledMsg = cancelJobId ? `Booking is an amendment of ${cancelJobId} || `: '';
    if (cancelJobId) {
      console.log('IS AMENDING JOB: ', cancelJobId)
    }

    console.log('For Guest: ', for_guest)
    console.log('Guest Detials: ', guestDetails)

    let paxFullName;
    let paxPhone;
    let paxEmail;

    if (for_guest) {
      paxFullName = [guestDetails?.first_name, guestDetails?.last_name].filter(Boolean).join(' ') || 'Guest Travelling';
      paxPhone = guestDetails?.phone || phone;
      paxEmail = guestDetails?.email || email;

      notes = `Booked by: \nName: ${full_name} \n\nBooked for: \n${paxListNote} \n---\n${notes}`
    } else {
      paxFullName = full_name;
      paxPhone = phone;
      paxEmail = email;

      if (record.pax_list && record.pax_list.length > 0) {
        notes = `Booker travelling with: \n${paxListNote} \n---\n${notes}`
      }
    }

    // Account specific variables
    const references = record?.references;
    const accUserID = qeuryLoginID?.cordic_user_id;


    console.log("accUserID: ", accUserID);

    let bookBody

    if (bookingType === "account") {
      console.log("bookingCapabilities: ", bookingCapabilities);

      bookBody = {
        book: true,
        isoTime: record.booked_for,
        uuid: record_id,
        // account specific
        bookingCapabilities: bookingCapabilities,
        // byAccUserID: accUserID,
        forAccUserID: guestAccUser ? guestDetails.user_id : null,
        references: references,
        //account specific
        payment: payment,
        card: card,
        returnUrl: "https://parkercarservice.webflow.io/payment-complete",
        name: paxFullName,
        phone: paxPhone,
        email: paxEmail,
        pickup: {
          address: pickup.premiseValue ? `${pickup.premise} | ${pickup.premiseValue}: ${pickup.address}` : pickup.address,
          postcode: pickup.postcode,
          latitude: pickup.latitude,
          longitude: pickup.longitude,
          usedWhat3Words: pickup.usedWhat3Words
        },
        dropoff: {
          address: dropoff.premiseValue ? `${dropoff.premise} | ${dropoff.premiseValue}: ${dropoff.address}` : dropoff.address,
          postcode: dropoff.postcode,
          latitude: dropoff.latitude,
          longitude: dropoff.longitude,
          usedWhat3Words: dropoff.usedWhat3Words
        },
        via: via,
        vehicleType: vehicleType,
        ringback: false,
        textback: true,
        verbVersion: "6.0",
        app: "Parker.webflow",
        device: for_guest ? `${cancelledMsg}Booked by: \nName: ${full_name} \nPhone: ${phone} \nEmail: ${email} \n\nBooked for: \n${paxListMemo} \n\nWeb`
          : `${cancelledMsg}Booker travelling with: \n${paxListMemo} \n\n'Web`,
        quotedEtaMins: 0,
        quotedAvailMins: 0,
        notes: notes,
        waitReturn: false
      }

    } else {

      bookBody = {
        book: true,
        isoTime: booked_for,
        uuid: record_id,
        payment: payment,
        card: card,
        returnUrl: "https://parkercarservice.webflow.io/payment-complete",
        name: paxFullName,
        phone: paxPhone,
        email: paxEmail,
        pickup: {
          address: pickup.premiseValue ? `${pickup.premise} | ${pickup.premiseValue}: ${pickup.address}` : pickup.address,
          postcode: pickup.postcode,
          latitude: pickup.latitude,
          longitude: pickup.longitude,
          premise: pickup.premiseValue,
          usedWhat3Words: pickup.usedWhat3Words
        },
        dropoff: {
          address: dropoff.premiseValue ? `${dropoff.premise} | ${dropoff.premiseValue}: ${dropoff.address}` : dropoff.address,
          postcode: dropoff.postcode,
          latitude: dropoff.latitude,
          longitude: dropoff.longitude,
          usedWhat3Words: dropoff.usedWhat3Words
        },
        via: via,
        vehicleType: vehicleType,
        ringback: false,
        textback: true,
        verbVersion: "6.0",
        app: "Parker.webflow",
        device: for_guest ? `${cancelledMsg}Booked by: \nName: ${full_name} \nPhone: ${phone} \nEmail: ${email} \n\nBooked for: \n${paxListMemo} \n\nWeb`
          : `${cancelledMsg}Booker travelling with: \n${paxListMemo} \n\n'Web`,
        quotedEtaMins: 0,
        quotedAvailMins: 0,
        notes: notes,
        waitReturn: false
      }
    };

    console.log("Book body: ", bookBody)


    const cordicBooking = await fetch('https://www.parkercorporate.co.uk/smartserver/SmartSrvISAPI.dll?book', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(bookBody)
    });

    const cordicBookingResult = await cordicBooking?.json();

    if (!cordicBooking.ok) {
      console.log("Cordic Booking Failed: ", cordicBookingResult.error, cordicBookingResult.errorCode);
      throw new Error("Cordic Booking Failed: " + cordicBookingResult.error);
    }

    console.log("cordic_result: ", cordicBookingResult)

    let booked;
    let booked_error;

    if (cordicBookingResult.errorCode) {
      console.log("FAILED BOOKING: ", cordicBookingResult);
      throw new Error("Fail Book: " + cordicBookingResult.errorCode + " - " + cordicBookingResult.error);

    } else {

      let { data: booked, error: booked_error } = await supabase
        .from("bookings")
        .update({
          status: "booked",
          cordic_job_id: cordicBookingResult.jobID,
          review: cordicBookingResult.review,
          base_price: cordicBookingResult.basePrice,
          price: cordicBookingResult.price,
          priceavailable: cordicBookingResult.priceAvailable,
          success_msg: cordicBookingResult
        })
        .eq("id", record.id)
        .select()
        .single();

      if (booked_error) {
        console.log("Failed to update successful booking: ", cordicBookingResult.jobID, booked_error);
        // Should retry but log for now
        return new Response(JSON.stringify({ ok: false, jobID: cordicBookingResult.jobID }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }

      console.log("MADE BOOKING: ", cordicBookingResult);

    }

    if (cancelJobId) {
      const { data: jobCancel, error: jobCancel_error }  = await supabaseSecret.functions.invoke('cancel-job', { 
        body: {
        loginID: p_cordic_login_id,
        jobID: cancelJobId,
        reason: `Passengaer ammended this booking, rebooked under job #${cordicBookingResult.jobID || 'JOB ID NOT CAUGHT' }`
        }
     })

     if (jobCancel_error || jobCancel.cancelJobResult.errorCode !== 0) {
      console.log("FAILED to cancel Job: ", cancelJobId, jobCancel_error )
     } else {
      console.log("Amended & Canceled Job: ", cancelJobId, )
     }
    };

    console.log("Booking updated");
    return new Response(JSON.stringify({ ok: true, jobID: cordicBookingResult.jobID }), {
      headers: { "Content-Type": "application/json" },
    });

  } catch (err) {
    let { data: errorUpdate, error: errorUpdate_error } = await supabase
      .from("bookings")
      .update({
        status: "failed",
        error_msg: err.message,
      })
      .eq("id", record.id)
      .select()
      .single();

    if (errorUpdate_error) {
      console.log("Failed to update booking error: ", errorUpdate_error);
    } else {
      console.log("Booking error updated", { errorUpdate, errorUpdate_error });
    }

    console.log("Booking catched", "error: ", err);
    return new Response(JSON.stringify({ error: "Caught Error", details: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
})