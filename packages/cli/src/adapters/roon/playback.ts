import { CallResult, RoonObject, generated, isRef } from '@roon-cli-kit/sdk';
import { OutputInfo, OutputVolume, PlayState, Playable, PlaybackOutcome, PlaybackPort, RpcOutcome, TransportCommand } from '../../application/ports';
import { CliError, codeOf, messageOf } from '../../domain/errors';
import { Link, RoonConnection } from './connection';
import { asHex, asId, asNumber, asText, member, numberOrZero } from './decode';
import { RoonReader } from './reader';

// Order of Sooloos.Broker.Api.ZoneState.
const ZONE_STATES: PlayState[] = ['playing', 'loading', 'paused', 'stopped'];
// Sooloos.Broker.Api.VolumeControlType.
const VOLUME_NONE = 0;
const VOLUME_DB = 1;
const VOLUME_FIXED = 4;
const VOLUME_UNAVAILABLE = 6;
const PLAY_NOW = 0;

function volumeOf(endpoint: RoonObject): OutputVolume {
  const type = numberOrZero(member(endpoint, 'VolumeControlType'));
  if ([VOLUME_NONE, VOLUME_FIXED, VOLUME_UNAVAILABLE].includes(type) || member(endpoint, 'SupportsVolumeDouble') !== true) {
    return { scale: 'none', value: null, min: null, max: null, step: null };
  }
  const min = numberOrZero(member(endpoint, 'MinVolumeDouble'));
  return {
    scale: type === VOLUME_DB || min < 0 ? 'db' : 'number', value: numberOrZero(member(endpoint, 'VolumeDouble')), min,
    max: numberOrZero(member(endpoint, 'MaxVolumeDouble')), step: asNumber(member(endpoint, 'VolumeStepDouble')),
  };
}

export class RoonPlayback implements PlaybackPort {
  constructor(private readonly connection: RoonConnection) {}

  private get conn(): Link {
    return this.connection.link;
  }

  async outputs(): Promise<OutputInfo[]> {
    const endpoints = await this.conn.listed('Endpoint', 'an output');
    return (await Promise.all(endpoints.map((e) => this.output(e)))).filter((o) => o !== null);
  }

  private async output(endpoint: RoonObject): Promise<OutputInfo | null> {
    const outputId = asHex(member(endpoint, 'EndpointId'));
    if (outputId === null) return null;
    const zone = await this.conn.load(member(endpoint, 'Zone'), 1000);
    const members = await this.conn.load(member(zone, 'Endpoints'), 1000);
    return {
      outputId, name: asText(member(endpoint, 'Name')) ?? '', device: asText(member(endpoint, 'DescriptiveName')), available: member(endpoint, 'IsAvailable') === true,
      state: zone ? ZONE_STATES[numberOrZero(member(zone, 'State'))] ?? null : null,
      groupSize: asNumber(members?.fields.$count), nowPlaying: await this.nowPlaying(zone), volume: volumeOf(endpoint),
    };
  }

  private async nowPlaying(zone: RoonObject | undefined): Promise<OutputInfo['nowPlaying']> {
    const ref = member(zone, 'NowPlaying');
    if (!isRef(ref)) return null;
    const playing = await this.conn.load(ref, 1000);
    const tracks = await this.conn.load(member(playing, 'Tracks'), 1000);
    const item = await this.conn.load((tracks?.fields.$items as unknown[] | undefined)?.[0], 1000);
    const track = await this.conn.load(member(item, 'Track'), 1000);
    return playing ? { title: asText(member(track, 'Title')), trackId: asId(member(track, 'TrackId')), queueItemId: asId(member(playing, 'TransportItemId')) } : null;
  }

  private endpoint(outputId: string): RoonObject {
    const found = this.conn.client.graph.findByType('Endpoint').find((e) => asHex(member(e, 'EndpointId')) === outputId);
    if (!found) throw new CliError('output_not_found', `Output ${outputId} is gone.`);
    return found;
  }

  private zoneOid(outputId: string): bigint {
    const zone = member(this.endpoint(outputId), 'Zone');
    if (!isRef(zone)) throw new CliError('no_zone', 'The output has no playback zone right now.');
    return zone.$ref;
  }

  /** The queue item of the output's zone as far as it is known right now; nothing is awaited. */
  private current(outputId: string): string | null | undefined {
    const { graph } = this.conn.client;
    const zone = member(this.endpoint(outputId), 'Zone');
    if (!isRef(zone)) return null;
    const known = graph.getObject(zone.$ref);
    if (!known || !Object.keys(known.fields).length) return undefined;
    const playing = member(known, 'NowPlaying');
    return isRef(playing) ? asId(member(graph.getObject(playing.$ref), 'TransportItemId')) ?? undefined : null;
  }

  async setVolume(outputId: string, value: number, checked: OutputVolume): Promise<RpcOutcome> {
    const now = volumeOf(this.endpoint(outputId));
    if ((['scale', 'min', 'max', 'step'] as const).some((k) => now[k] !== checked[k])) {
      throw new CliError('volume_changed', 'The volume scale of the output has just changed, so the volume was left alone.');
    }
    const r = await this.conn.request(new generated.EndpointApi(this.conn.client, this.endpoint(outputId).oid).setVolumeDouble(value));
    return { ok: r.success, status: r.status };
  }

  transport(outputId: string, command: TransportCommand): Promise<PlaybackOutcome> {
    const replaced = this.current(outputId);
    const zone = new generated.ZoneApi(this.conn.client, this.zoneOid(outputId));
    switch (command) {
      case 'play': zone.play(); break;
      case 'pause': zone.pause(); break;
      case 'resume': zone.unpause(); break;
      case 'stop': zone.stop(); break;
      case 'next': zone.next(); break;
      case 'previous': zone.previous(); break;
    }
    return Promise.resolve({ ok: true, status: 'Sent', replaced });
  }

  async play(outputId: string, what: Playable, options: { shuffle: boolean; volume: Pick<OutputVolume, 'scale' | 'value'> | null }): Promise<PlaybackOutcome> {
    const start = await this.prepare(what, { Priority: PLAY_NOW, Shuffle: options.shuffle }).catch((error: unknown) => {
      // Nothing was sent yet, whatever the reason.
      throw error instanceof CliError ? error : new CliError(codeOf(error), messageOf(error));
    });
    // Something else may have turned the output up while the music was being looked up.
    const now = volumeOf(this.endpoint(outputId));
    if (options.volume !== null && (now.value !== options.volume.value || now.scale !== options.volume.scale)) {
      throw new CliError('volume_changed', 'The volume was changed again by something else.');
    }
    const replaced = this.current(outputId);
    const r = await this.conn.request(start(this.zoneOid(outputId), this.conn.client.profile()));
    return { ok: r.success, status: r.status, replaced };
  }

  /** Look up everything a request needs, so that nothing is awaited between the last check and sending it. */
  private async prepare(what: Playable, parameters: Record<string, unknown>): Promise<(zone: bigint, profile: Buffer) => Promise<CallResult>> {
    const { transport } = this.conn.api;
    const reader = new RoonReader(this.conn);
    switch (what.kind) {
      case 'playlist': {
        const playlist = await reader.playlistRef(what.playlistId);
        const from = what.fromItemId === null ? null : (await reader.playlistItems(playlist)).find((i) => i.entry.itemId === what.fromItemId);
        if (from === undefined) throw new CliError('entry_not_found', `Playlist entry ${what.fromItemId ?? ''} does not exist.`);
        return (zone, profile) => transport.playPlaylist(zone, profile, parameters, this.conn.oid(playlist), from ? this.conn.oid(from.ref) : 0n);
      }
      case 'album': {
        const album = await this.conn.client.getAlbumLiteRef(BigInt(what.albumId));
        return (zone, profile) => transport.playAlbum(zone, profile, parameters, album, false, false);
      }
      case 'tracks': {
        const tracks = await reader.trackOids(what.trackIds);
        return (zone, profile) => transport.playTracks(zone, profile, parameters, tracks);
      }
    }
  }
}
