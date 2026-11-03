ALTER TABLE "reservations" ADD COLUMN "arrival_time" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "departure_time" text;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tasks_inspection_reservation" ON "tasks" USING btree ("reservation_id") WHERE type = 'inspection' AND status <> 'cancelled';