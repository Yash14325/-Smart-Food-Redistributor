# SurplusServe

SurplusServe is a social-impact, AI-enabled web platform for redistributing surplus food to underserved communities. It lets donors publish surplus meals with pickup location data, lets receivers book available food, and gives operations teams a real-time view of bookings, completed handoffs, and impact.

## Features

- Donor form with validation and clean status messages
- Donor pickup location storage with latitude and longitude
- Pickup window, safety status, and storage notes for safer redistribution
- Receiver view with Leaflet map, 5 km radius, and donation markers
- Receiver booking workflow with name, phone, community, people served, urgency, food preference, and need notes
- Donor handoff board showing who booked the food
- Status lifecycle: available, booked, completed
- Completed food is removed from receiver booking availability
- Admin dashboard with totals, receiver details, fulfillment rate, CO2e impact, status, and location records
- Firebase Authentication and Firestore integration when available
- Email/password signup and login with donor, receiver, and admin roles
- Local AI + RAG-style matching score based on availability, distance, receiver need context, and retrieved food-distribution guidance
- Responsive UI for desktop and mobile screens

## Project Structure

```text
.
|-- app.js       # App state, form handling, map logic, dashboard rendering
|-- firebase.js  # Firebase initialization
|-- ui.css       # Responsive styling
|-- ui.html      # Main app markup
`-- README.md
```

## Run Locally

Open `ui.html` in a browser.

For best results with geolocation and remote CDN assets, serve the folder with a local static server:

```bash
npx serve .
```

Then open the local URL shown in the terminal.

## Firebase Notes

The app uses Firebase Web SDK v8 from CDN. It uses email/password Firebase Authentication and stores role profiles in the `users` collection.

Enable these Firebase services:

1. Authentication -> Sign-in method -> Email/Password
2. Firestore Database

Required collections:

```text
users
donations
```

The `firestore.rules` file contains safer role-based rules for donor, receiver, and admin workflows.

Recommended document shape for `donations`:

```json
{
  "donorName": "Community Kitchen",
  "phone": "9876543210",
  "location": "Pickup address",
  "lat": 16.5062,
  "lng": 80.648,
  "foodType": "Meals",
  "quantity": 120,
  "delivery": "Needed",
  "status": "available",
  "receiver": null,
  "createdAt": "server timestamp",
  "updatedAt": "server timestamp"
}
```

Recommended document shape for `users/{uid}`:

```json
{
  "uid": "firebase auth uid",
  "name": "Community Kitchen",
  "phone": "9876543210",
  "email": "user@example.com",
  "role": "donor",
  "createdAt": "server timestamp",
  "updatedAt": "server timestamp"
}
```

For admin accounts, create a normal account first, then manually change that user's `users/{uid}.role` to `admin` in the Firebase console. Do not allow public admin signup in production.

## AI and RAG Notes

The current build includes a local RAG-style matcher so the feature works without paid APIs. The receiver provides people served, urgency, food preference, and need notes. The app retrieves relevant guidance from an in-app food redistribution knowledge base, combines it with distance, pickup-window, safety, availability, and delivery signals, then ranks donations with an explainable AI match score.

For a real Gemini LLM setup, use a backend or Firebase Cloud Function to call Gemini securely. Do not expose a Gemini API key in browser JavaScript. A safe production flow is:

1. Frontend sends donation + receiver context to a backend endpoint.
2. Backend retrieves matching guidance from the project knowledge base.
3. Backend calls Gemini with the retrieved context and returns a short recommendation.
4. Frontend displays the recommendation while Firestore remains the source of truth for bookings.
