import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Swords, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/stores/locale-store';
import { fetchAdminRooms, forceCloseAdminRoom } from './admin-api';

export function AdminRoomsCard() {
  const { t } = useI18n();
  const queryClient = useQueryClient();

  const roomsQuery = useQuery({
    queryKey: ['admin', 'rooms'],
    queryFn: ({ signal }) => fetchAdminRooms(signal),
    retry: false,
  });

  const closeMutation = useMutation({
    mutationFn: (code: string) => forceCloseAdminRoom(code),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'rooms'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const rooms = roomsQuery.data?.rooms ?? [];

  return (
    <Card className="border-border bg-surface" data-testid="admin-rooms-card">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base">
            <Swords className="size-4 text-primary" aria-hidden="true" />
            <span>{t('admin.rooms.title')}</span>
            <Badge variant="outline" className="font-mono text-[10px]">
              {rooms.length}
            </Badge>
          </CardTitle>
          <CardDescription>{t('admin.rooms.description')}</CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={roomsQuery.isFetching}
          onClick={() => void roomsQuery.refetch()}
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          <span>{t('admin.rooms.refresh')}</span>
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {rooms.map((room) => (
          <div
            key={room.code}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas/60 px-3 py-2.5 text-sm"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-semibold text-foreground">{room.code}</span>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {room.game_slug} / {room.mode_id}
                </Badge>
                <Badge variant="secondary" className="text-[10px]">
                  {room.phase}
                </Badge>
                {!room.is_public ? (
                  <Badge variant="outline" className="text-[10px]">
                    {t('admin.rooms.private')}
                  </Badge>
                ) : null}
              </div>
              <p className="font-mono text-xs text-muted-foreground">
                {room.host_name} · {room.player_count}/{room.max_players} · {room.spectator_count}{' '}
                {t('admin.rooms.spectators')}
              </p>
            </div>
            <Button
              variant="destructive"
              size="sm"
              disabled={closeMutation.isPending}
              onClick={() => closeMutation.mutate(room.code)}
            >
              <XCircle className="size-3.5" aria-hidden="true" />
              <span>{t('admin.rooms.forceClose')}</span>
            </Button>
          </div>
        ))}
        {!roomsQuery.isLoading && rooms.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('admin.rooms.empty')}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
