# parking_webapp,Parklane: Parking Management Application
Project Overview
Parklane is a parking management application designed to help parking owners manage vehicles, parking spaces, tickets, reservations, and customer bookings from one interface.

The application provides separate admin and customer dashboards. Administrators can configure parking capacity, issue tickets, monitor vehicles, review reservations, and record payments. Customers can check estimated availability and reserve parking spaces or future time slots.

Parklane also includes vehicle-number scanning assistance and an option for the parking owner to display a UPI payment QR after a successful booking.

Project status: Parklane is currently a local demo and prototype. Its login, data storage, and payment handling are not designed for secure public deployment.

Problem Statement
Parking facilities often depend on manual records to track available spaces, vehicle entries, exits, and payments. This can make it difficult for staff to know how many spaces are available or whether a customer has already reserved a space.

Customers may also need to visit a parking location before knowing whether space is available. If bookings are recorded manually, duplicate reservations or overlapping bookings can occur.

Parklane addresses these problems by bringing parking operations and customer reservations together in a browser-based application.

Project Objectives
The main objectives of Parklane are to:

Help administrators manage car and bike parking.
Display estimated parking availability.
Allow customers to reserve parking online.
Reduce overlapping reservations for the same vehicle.
Assist staff with vehicle entry and exit.
Provide a simple way to display the owner’s payment QR.
Keep ticket and reservation information organized.
Offer an interface that works on desktop and mobile screens.
Technologies Used
React
React is used to build the user interface. The admin dashboard, customer dashboard, booking forms, reservation cards, and parking-space displays are implemented as React components.

React updates the interface when users select spaces, enter booking details, change settings, or review reservations.

JavaScript
JavaScript is used for application logic, including:

Booking validation
Parking availability calculations
Reservation conflict checks
Ticket management
Payment preference handling
Communication with the parking API
Vite
Vite provides the development server and build tools. It runs the application locally and builds the frontend for production.

The project also mounts its parking API through the Vite server for this demo.

Node.js
Node.js runs the development server and the parking API. The API handles reservations, capacity information, and booking payment settings.

HTML and CSS
HTML provides the structure of the application, while CSS is used for layouts, colors, forms, cards, buttons, and responsive design.

Tesseract.js
Tesseract.js provides optical character recognition, or OCR, to assist with reading vehicle registration numbers from camera images or uploaded photographs.

The result is a suggestion, not a guaranteed recognition result. The operator must review and correct the number before proceeding.

Recharts
Recharts is used to display charts on the administrator dashboard, including an overview of recent vehicle arrivals.

Lucide React
Lucide React provides icons for navigation, vehicles, tickets, payments, and other dashboard actions.

Browser Storage and JSON Files
The demo uses browser storage for information such as local accounts, parking tickets, and some desk settings.

The app server stores shared reservation and capacity information in local JSON files. This is suitable for a local prototype but is not a replacement for a secure shared database.

Main Features
1. Admin Login
The application provides an administrator sign-in screen. On first use, the administrator can set up a local demo account in the browser.

After signing in, the administrator can access the parking desk and manage the application’s parking features.

The login is for demonstration only. It does not provide production-grade authentication or secure access control.

2. Customer Login
Customers can create a local demo account and sign in to access the customer dashboard.

The dashboard groups parking availability, reservations, numbered spaces, and time-slot booking into separate sections.

Accounts are stored in the browser and are not shared automatically between devices or different application addresses.

3. Parking Capacity Management
The administrator can set separate parking capacities for cars and bikes.

These capacities are used to display estimated availability and determine how many reservations can be accepted for a time window.

The administrator can update capacity as the parking facility changes.

4. Parking Availability
The customer dashboard displays estimated car and bike availability when the parking desk is connected.

The estimates are based on information recorded by the desk, not physical sensors. If vehicles are not recorded correctly, the displayed availability may differ from the actual parking lot.

When the desk is offline, current occupancy is shown as unknown rather than being presented as live information.

5. Numbered Parking Spaces
When the desk is connected, customers can see numbered spaces for supported parking capacities.

Available spaces can be selected for an immediate reservation. Occupied, reserved, and unknown spaces are shown differently.

An immediate numbered-space reservation is held for 30 minutes. The desk must be connected because the application needs recent occupancy information.

6. Future Time-Slot Booking
Customers can book a future parking time slot using saved parking capacity.

The customer selects:

Vehicle type
Date
Time slot
Name and vehicle number
Optional phone number
Preferred payment method
The current customer interface offers two-hour time windows. A future booking is capacity-based and does not assign a specific numbered space.

If the desk is offline, future booking can still work using previously saved capacity, provided the app server remains running. These estimates count reservations but do not account for walk-in vehicles.

A scheduled reservation is released if the customer has not arrived within 30 minutes after its start time.

7. Reservation Conflict Checks
Parklane checks whether the same vehicle already has an active reservation that overlaps the requested time.

If a conflict exists, the application prevents the new booking and asks the customer to review their existing reservations or contact the parking desk.

The same vehicle can book another time that does not overlap its existing reservation.

8. Reservation Management
Customers can view active reservations saved in their current browser and cancel them when needed.

Administrators can view active reservations from the desk, check customers in, cancel reservations, and extend a hold where available.

Reservation codes help staff identify a customer’s booking at the entrance.

9. Booking Payment QR
The administrator can upload the parking owner’s UPI QR image and set a fixed booking fee.

When a customer chooses UPI and successfully creates a new reservation, the application displays the QR and booking fee. The customer can scan the QR using a UPI application.

The booking fee is separate from parking charges. The application does not automatically verify the transfer, confirm payment, issue refunds, or deduct the booking fee from the final parking ticket. The owner must verify payment manually.

10. Vehicle Entry and Exit
The parking desk can create a ticket when a vehicle arrives. The operator enters or checks the vehicle number, selects the vehicle type, and can record the occupied space number.

At exit, the operator reviews the ticket, records the payment method, and completes the parking session.

11. Vehicle Number Scanning Assistance
The entry and exit forms can use a camera or a close-up photograph to suggest a vehicle registration number.

The operator must check the suggested number before using it. Scanning is not fully automatic vehicle entry or exit, and recognition can be affected by lighting, image quality, and plate format.

12. Parking Rates and Tickets
The administrator can configure hourly parking rates for cars and bikes.

The demo calculates parking fees by rounding the duration up to the next hour, with a minimum charge of one hour. Each ticket retains the rate recorded when it was created.

Tickets and completed receipts can be printed.

13. Search, Reports, and Exports
The admin dashboard supports searching tickets by vehicle number, ticket ID, or parking space.

It also provides recent activity, a daily summary, an arrivals chart, and CSV export options for tickets and active reservations.

Exported files can contain customer and vehicle information and should be handled carefully.

14. Long-Stay Monitoring
The administrator can set a long-stay threshold to identify vehicles that have remained parked for an extended period.

The application highlights matching active tickets while the desk is open. It does not send notifications.

How to Run the Application
Requirements
To run Parklane locally, install:

Node.js
npm
A modern web browser
For camera scanning, the browser must support camera access and the user must grant permission.

Installation
Open a terminal in the project folder and install the dependencies:

Start the development server:

Open the parking application in your browser:

If Vite displays a different address or port in the terminal, use that address instead.

How to Use the Admin Dashboard
Step 1: Create an Admin Account
Open the parking application.
Select Admin.
Choose Set up admin.
Enter an email address and password.
Create the local demo account and sign in.
Do not use a real or sensitive password for this demo.

Step 2: Set Parking Capacity
Open Parking capacity or Set slots from the admin menu.
Enter the number of car spaces.
Enter the number of bike spaces.
Save the settings.
The desk publishes this capacity to the app server so customers can use it for reservations.

Step 3: Configure the Payment QR
Open Booking payment QR in the admin menu.
Enter the fixed booking fee.
Upload the parking owner’s UPI QR image.
Verify the payee by scanning the image with a UPI application.
Save the settings.
Supported image formats are PNG, JPEG, and WebP, with a maximum size of 150 KB.

Step 4: Manage Reservations
Open Reservations.
Review the customer’s vehicle number, reservation time, and booking code.
Verify any payment manually.
Select Check in when the customer arrives.
Cancel a reservation when appropriate.
Step 5: Record Entry and Exit
Select New ticket or Scan entry.
Enter or scan the vehicle number and review it.
Select car or bike and record the space if known.
Issue the ticket.
At exit, find the active ticket, record the payment method, and complete the exit.
How to Use the Customer Dashboard
Open the parking application.
Select Customer and create a local demo account.
Sign in and review estimated parking availability.
Choose an available numbered space or a future time slot.
Enter your name, vehicle number, and payment preference.
Confirm the reservation.
Save the booking code and show it at the parking entrance.
For UPI booking fees, the owner’s configured QR appears after the reservation succeeds. Verify the payee and amount in your payment app, and show payment confirmation to the parking owner.

If a booking conflicts with an existing reservation, check Your reservations, choose a different time, or ask the desk for help.

Limitations and Future Improvements
Parklane is a prototype. Its login is browser-local, and it does not provide secure shared accounts or production authorization. Parking availability is an estimate, QR payments are manually verified, and vehicle scanning requires human review.

Future development could include secure server-side authentication, a shared database, verified payment gateway integration, automatic notifications, improved reporting, and integration with physical parking sensors.

Parklane provides a foundation for exploring digital parking management while clearly separating demo functionality from the security and reliability required for a production service.
