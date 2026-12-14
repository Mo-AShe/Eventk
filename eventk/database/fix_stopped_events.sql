-- Run once. Only published events hold a venue slot, so stopping an event frees it.
begin;
alter table events drop constraint events_venue_id_tstzrange_excl;
alter table events add constraint events_venue_id_tstzrange_excl
  exclude using gist(venue_id with =, tstzrange(starts_at,ends_at) with &&)
  where (venue_status='approved' and status='approved');
commit;
