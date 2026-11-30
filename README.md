# OneCar — React + Express + MongoDB

Cab booking for India in the style of Rapido: customers book, **nearby drivers accept**, the customer gets a **ride PIN** and **live tracking**. Prices are in ₹ INR, times are IST.

## How a ride works

```
customer books ─► searching ─driver accepts─► accepted ─driver arrives─► arrived ─PIN entered─► ongoing ─► completed
 (online pay: awaiting_payment first)            │                                                          (commission: expected → earned)
                                                 └─ driver drops it → back to "searching"
 nobody accepts in time → expired        customer/admin cancels → cancelled
```

- **Customer** (`/`, `/track`): book "Ride now" or schedule ≥ 30 min ahead; pay cash or Razorpay; track the driver live, see the 4-digit PIN, call the driver, cancel before the ride starts.
- **Driver** (`/driver/register`, `/driver/login`, `/driver`): register with licence + vehicle → **admin approves** → sign in, go Online, accept requests, navigate, enter the customer's PIN to start, complete, see earnings. Location is sent from the phone's GPS (every 4 s during a ride).
- **Admin** (`/admin/login`): approve / reject / suspend drivers, watch all rides (and cancel in an emergency), set prices per category and the commission (**5 %** by default), earnings reports, customers. Admins do **not** accept or reject rides any more.

## Run locally

```bash
cd backend && cp .env.example .env && npm install
npm run seed        # creates the admin from ADMIN_* in .env
npm run dev         # http://localhost:5000/api/health

cd .. && cp .env.example .env && npm install && npm run dev   # http://localhost:5173
```
`cd backend && npm test` runs the unit tests (fares, 5 % commission, PIN, distance, phone/registration/IST parsing, payment signature).

## Deploy (unchanged)
Website → Vercel (`VITE_API_BASE_URL=https://<api>/api`). API → Render (root `backend`, build `npm install`, start `npm start`). Database → MongoDB Atlas. On first start the API sets commission to 5 % once (see `ensureDefaults` in `models/Setting.js`).

## Live tracking, in short
The driver portal streams GPS to `POST /api/driver/location`; the customer page polls `GET /api/bookings/track` every 4 s and glides the car marker between points, with an OSRM road route + ETA. Browsers stop sending GPS when the screen is off or the tab is hidden, so the driver portal keeps the screen awake (Wake Lock) and warns if GPS is blocked. For true background tracking a native driver app would be needed.

## Not included
OTP phone verification (paid SMS), Razorpay webhooks/automated refunds, push notifications, GST invoices, multi-admin roles. Public OSRM/Nominatim are rate-limited — use a paid map provider at scale.
