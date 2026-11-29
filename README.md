# BulkSetu — Production MERN B2B E-Commerce Platform

A deployable **MongoDB + Express + React + Node.js** B2B wholesale marketplace built 1-to-1 from the BulkSetu wireframe (excluding delivery tracking, coupons/promo codes, and WhatsApp).

## Key Features
- **10/90 Split Payment via Razorpay**: Buyers pay **10% upfront** via Razorpay to submit an order request to Admin. Once Admin approves the order in the Admin Dashboard, the **90% balance payment unlocks** so the buyer can pay **before or after delivery**.
- **20 Pre-Seeded Wholesale Products + Editable Bulk Slabs**: All 20 items from the attached price list (Wheat Atta, Basmati Rice, Non-Basmati Rice, Arhar Dal, Urad Dal, Rajma Chitra, Mustard Oil, Soybean Oil, Desi Ghee, Refined Sunflower Oil, Sugar, Turmeric Powder, Red Chilli Powder, Garam Masala, Salt (Iodised), Chana Dal, Moong Dal, Besan, Maida, Cumin Seeds) seeded with bulk quantity slabs, MOQ, HSN codes, and GST rates — **100% editable via Admin Dashboard**.
- **Automated Indian GST Engine & PDF Tax Invoices**: Automatically calculates **CGST + SGST** (intra-state) or **IGST** (inter-state) based on Seller State vs. Buyer State, and generates downloadable **PDF GST Tax Invoices** (`pdfkit`) with HSN codes and 10/90 payment settlement receipts.
- **Cancel / Return / Refund Flows**: Buyers can submit cancellation or return requests from **My Orders**; Admins approve/reject requests and trigger Razorpay refunds directly from the Admin Dashboard.
- **Email & SMS Notifications**: Wired for **Nodemailer (SMTP)** and **Twilio (SMS)** using `.env` placeholders (no WhatsApp).
- **Verified Buyer Reviews**: Star ratings and reviews on Product Detail pages with verified-purchase badges.
- **Production Security Hardening**: Helmet CSP/HSTS, strict CORS allowlist, tiered rate limiting (global, auth, payment), NoSQL injection sanitization (`express-mongo-sanitize`), XSS sanitization (`xss`), HPP protection, prototype pollution guard, Zod schema validation, bcryptjs (12 rounds) + 5-attempt login lockout, `httpOnly` JWT cookies, IDOR ownership checks, server-side price/GST recalculation, and timing-safe Razorpay HMAC-SHA256 signature verification.

## Quick Start (Local Development)

### 1. Configure Backend Environment
```bash
cd backend
cp .env.example .env
```
Edit `backend/.env` to add your real credentials when ready for production:
- `MONGO_URI` — MongoDB Atlas or local MongoDB URI
- `JWT_SECRET` — strong 64-character random string
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (set `RAZORPAY_MOCK_MODE=false` for live Razorpay)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (Nodemailer email credentials)
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` (Twilio SMS credentials)

### 2. Install Dependencies & Seed the 20 Wholesale Items
```bash
cd backend
npm install
npm run seed
npm run dev
```

### 3. Run the React Frontend
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.

### Default Seeded Accounts (change immediately in production)
- **Admin**: `admin@bulksetu.in` / `Admin@BulkSetu2026!`
- **Demo Buyer**: `orders@guptatraders.in` / `Buyer@BulkSetu2026!`

## Production Deployment (Docker Compose)
```bash
cp backend/.env.example backend/.env
# Edit backend/.env with production secrets & live keys
docker compose up -d --build
docker compose exec backend npm run seed
```
The frontend + Nginx reverse proxy will be live on port `80` (place behind Cloudflare or Let's Encrypt TLS for HTTPS).
