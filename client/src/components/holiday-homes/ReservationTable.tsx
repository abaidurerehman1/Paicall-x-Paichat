/** HHO-02: a list of reservations (property page, reservations page). */
import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CHANNEL, RES_STATUS, SOURCE, day, money, type Reservation } from "./shared";

export function ReservationTable({ rows, hideProperty, empty, onOpen }: { rows: Reservation[]; hideProperty?: boolean; empty: string; onOpen?: (r: Reservation) => void }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground py-4">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Dates</TableHead>
            {!hideProperty && <TableHead>Property</TableHead>}
            <TableHead>Guest</TableHead>
            <TableHead>Channel</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id} className={onOpen ? "cursor-pointer" : undefined} onClick={() => onOpen?.(r)} data-testid={`row-reservation-${r.id}`}>
              <TableCell className="whitespace-nowrap">
                {day(r.checkIn)} – {day(r.checkOut)}
                <div className="text-xs text-muted-foreground">{r.nights} night{r.nights === 1 ? "" : "s"}</div>
              </TableCell>
              {!hideProperty && <TableCell className="font-medium">{r.propertyName}</TableCell>}
              <TableCell>
                {r.kind === "block" ? <span className="text-muted-foreground">Blocked</span> : r.guestName ?? <span className="text-muted-foreground">Guest</span>}
                {r.guestsCount ? <div className="text-xs text-muted-foreground">{r.guestsCount} guests</div> : null}
              </TableCell>
              <TableCell className="text-sm">
                {CHANNEL[r.channel] ?? r.channel}
                <div className="text-xs text-muted-foreground">{SOURCE[r.source] ?? r.source}</div>
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-1">
                  <Badge variant={r.status === "cancelled" ? "outline" : r.status === "confirmed" ? "default" : "secondary"}>{RES_STATUS[r.status] ?? r.status}</Badge>
                  {r.conflictWithId && (
                    <Badge variant="destructive" className="gap-1" data-testid={`badge-conflict-${r.id}`}><AlertTriangle className="h-3 w-3" />Double booking</Badge>
                  )}
                </div>
              </TableCell>
              <TableCell className="text-right whitespace-nowrap">{money(r.totalAmount, r.currency) ?? "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
