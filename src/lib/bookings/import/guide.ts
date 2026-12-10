import type { BookingImportKind } from "./files";

/**
 * What each bookings spreadsheet is and which columns it takes, in the words
 * shown on the import page. The readers in `files.ts` decide; a test keeps
 * the two in step. docs/bookings-import.md says how to make each file from
 * the earlier booking app.
 */
export type BookingImportGuide = {
  title: string;
  about: string;
  matchedBy: string;
  columns: { name: string; needed?: boolean; about: string }[];
};

/** Later files lean on earlier ones. */
export const BOOKING_IMPORT_ORDER: BookingImportKind[] = ["workshops", "dates", "bookings"];

/** The budget's files, from Bookings → Budget in the earlier app. Sizes and date costs lean on workshops and dates. */
export const BUDGET_IMPORT_ORDER: BookingImportKind[] = [
  "fixed_costs",
  "material_rates",
  "other_income",
  "workshop_sizes",
  "date_costs",
  "vendors",
  "supplies",
];

export const BOOKING_IMPORT_GUIDE: Record<BookingImportKind, BookingImportGuide> = {
  workshops: {
    title: "Workshops",
    about:
      "What you teach: its name, length, usual places, where it happens and the shop product that sells it.",
    matchedBy:
      "Matched by the id from your earlier app, else by its shop product, else by name. A column that isn't in the file is left alone.",
    columns: [
      { name: "id", about: "The workshop's id in your earlier app, so dates can point at it" },
      { name: "name", needed: true, about: "The workshop's name (title is fine too)" },
      { name: "description", about: "What people will make" },
      { name: "duration_minutes", about: "How long it runs, in minutes" },
      { name: "capacity", about: "Usual places on a date (default_capacity is fine too)" },
      {
        name: "price",
        about:
          "Price per place, for booking on your own pages; leave it out for shop-sold workshops",
      },
      { name: "location", about: "Where it happens, shown to customers" },
      { name: "shopify_product_id", about: "The shop product that sells it" },
      { name: "shopify_variant_id", about: "The variant to put in the cart" },
      { name: "active", about: "no for a workshop you no longer run" },
    ],
  },
  dates: {
    title: "Dates",
    about:
      "Each date a workshop runs, with its places and whether it is private, closed or cancelled.",
    matchedBy:
      "A date keeps its id from your earlier app, so carts and orders that carry it still land on it. Otherwise matched by workshop and start.",
    columns: [
      {
        name: "id",
        about: "The date's id in your earlier app: the “Session ID” in carts and orders",
      },
      {
        name: "workshop_id",
        needed: true,
        about: "The workshop's id from the workshops file (or workshop, its name)",
      },
      { name: "workshop", about: "The workshop's name, when there's no workshop_id" },
      { name: "starts_at", needed: true, about: "Day and time it starts" },
      { name: "ends_at", about: "When it ends; empty means the workshop's length" },
      { name: "capacity", about: "Places on this date" },
      { name: "status", about: "scheduled, full, completed or cancelled" },
      { name: "bookings_closed", about: "yes when it stopped taking bookings" },
      { name: "private", about: "yes for a private class" },
      { name: "notes", about: "A note for the team" },
      {
        name: "shared_group",
        about: "The same word or id on dates that share one room (capacity_group_id)",
      },
      { name: "shared_capacity", about: "Places the room holds between them" },
    ],
  },
  bookings: {
    title: "Bookings",
    about:
      "Who booked which date. Nobody is emailed; what your earlier app already sent is noted so it isn't sent again.",
    matchedBy:
      "Matched by the id from your earlier app, else by Eventbrite order, else by shop order and date. A booking the shop sync or Eventbrite has already made here is matched, not doubled.",
    columns: [
      { name: "id", about: "The booking's id in your earlier app" },
      { name: "session_id", needed: true, about: "The date's id, as in the dates file" },
      { name: "customer_name", about: "Their name" },
      { name: "customer_email", about: "Their email, for reminders" },
      { name: "customer_phone", about: "Their phone number, kept for you" },
      { name: "sms_opt_in", about: "yes if they agreed to text messages" },
      { name: "seats", needed: true, about: "Places booked, 1 to 50" },
      { name: "status", about: "confirmed, attended, no_show or cancelled" },
      { name: "source", about: "shopify, manual or eventbrite" },
      { name: "shopify_order_id", about: "The shop order's id, so refunds still follow it" },
      { name: "shopify_order_number", about: "The order number people see, like #1042" },
      {
        name: "eventbrite_order_id",
        about:
          "The Eventbrite order's number, so Eventbrite's changes follow it and it's never added twice",
      },
      { name: "notes", about: "Your note on the booking" },
      { name: "tags", about: "Tags, with ; between them" },
      { name: "email_opt_in", about: "no if this booking's emails were switched off" },
      { name: "created_at", about: "When they booked" },
      { name: "cancelled_at", about: "When it was cancelled" },
      { name: "reminder_sent_at", about: "When the reminder went, if it did" },
      { name: "day_of_sent_at", about: "When the day-of reminder went, if it did" },
      { name: "followup_sent_at", about: "When the thank-you went, if it did" },
      {
        name: "reminder_text_sent_at",
        about: "When the reminder text went; empty counts as gone if the reminder email went",
      },
      { name: "day_of_text_sent_at", about: "When the day-of reminder text went, if it did" },
      { name: "followup_text_sent_at", about: "When the thank-you text went, if it did" },
      { name: "amount_paid", about: "What they paid, if you know" },
    ],
  },
  fixed_costs: {
    title: "Budget: fixed costs",
    about:
      "What the studio costs each month whatever happens (rent, internet), with the months each amount applied.",
    matchedBy:
      "Matched by the id from your earlier app, else by name and first month. A rent that changed is two rows, each with its months.",
    columns: [
      { name: "id", about: "The cost's id in your earlier app" },
      { name: "name", needed: true, about: "What it is, like Rent" },
      { name: "amount", needed: true, about: "What it costs a month" },
      { name: "effective_from", about: "The first month it applies; empty means always" },
      { name: "effective_to", about: "The last month it applies; empty means still going" },
      { name: "active", about: "no for a cost you've switched off" },
    ],
  },
  material_rates: {
    title: "Budget: material rates",
    about: "What materials cost by the square foot of a project (yarn, backing, glue).",
    matchedBy: "Matched by the id from your earlier app, else by name.",
    columns: [
      { name: "id", about: "The material's id in your earlier app" },
      { name: "name", needed: true, about: "What it is, like Yarn" },
      { name: "cost_per_sqft", needed: true, about: "What it costs a square foot, like 0.0125" },
      { name: "active", about: "no for a material you no longer count" },
    ],
  },
  other_income: {
    title: "Budget: other income",
    about: "Money in that wasn't a booking, like a private class paid by invoice.",
    matchedBy:
      "Matched by the id from your earlier app, else by what it was for, its amount and its day.",
    columns: [
      { name: "id", about: "The entry's id in your earlier app" },
      { name: "label", needed: true, about: "What it was for" },
      { name: "amount", needed: true, about: "How much came in" },
      { name: "received_on", needed: true, about: "The day it came in" },
    ],
  },
  workshop_sizes: {
    title: "Budget: workshop sizes",
    about: "Each workshop's project size, so materials can be counted by the square foot.",
    matchedBy:
      "Matched to a workshop already here by the id from your earlier app, else by name. Bring your workshops in first.",
    columns: [
      { name: "workshop_id", needed: true, about: "The workshop's id (id is fine too), or name" },
      { name: "workshop", about: "The workshop's name, when there's no id" },
      { name: "frame_width_in", needed: true, about: "Project width in inches" },
      { name: "frame_height_in", needed: true, about: "Project height in inches" },
    ],
  },
  date_costs: {
    title: "Budget: each date's costs",
    about:
      "What a date has of its own: who taught it, a flat teaching fee, a different project size.",
    matchedBy:
      "Matched to a date already here by the id from your earlier app. Bring your dates in first. A cost the file leaves empty stays as it is.",
    columns: [
      { name: "session_id", needed: true, about: "The date's id, as in the dates file" },
      { name: "teaching_cost", about: "A flat fee for teaching it, instead of the hourly rate" },
      { name: "taught_by", about: "me or contractor" },
      { name: "frame_width_in", about: "This date's project width in inches" },
      { name: "frame_height_in", about: "This date's project height in inches" },
    ],
  },
  vendors: {
    title: "Classroom: vendors",
    about: "Where your classroom supplies come from, with how to reach them and how to order.",
    matchedBy: "Matched by name. A column that isn't in the file is left alone.",
    columns: [
      { name: "name", needed: true, about: "The vendor's name" },
      { name: "email", about: "Their email" },
      { name: "website", needed: true, about: "Their website (can be empty)" },
      { name: "note", about: "How you order: a portal, a rep's name, a minimum" },
    ],
  },
  supplies: {
    title: "Classroom: supplies",
    about:
      "What classes use up: what one costs, how much each student uses, which workshops use it and how many are on the shelf.",
    matchedBy:
      "Matched by the id from your earlier app, else by name. Bring your workshops (and vendors) in first. A new supply starts from the count in the file; one already here keeps its own count.",
    columns: [
      { name: "id", about: "The supply's id in your earlier app" },
      { name: "name", needed: true, about: "What it is, like Backing cloth" },
      { name: "vendor", about: "Who you buy it from, by name" },
      { name: "per_student", needed: true, about: "How much one student uses (0.5 is fine)" },
      { name: "unit_cost", about: "What one costs, for the budget's materials" },
      { name: "qty_on_hand", about: "How many are on the shelf now" },
      { name: "lead_time_days", about: "Days an order takes to arrive" },
      { name: "safety_stock", about: "A buffer to keep on hand" },
      { name: "coverage_days", about: "Days an order should last" },
      { name: "notes", about: "Your notes" },
      { name: "active", about: "no for a supply you no longer use" },
      {
        name: "workshop_ids",
        about: "The workshops that use it: their ids from the workshops file, with ; between",
      },
    ],
  },
};
