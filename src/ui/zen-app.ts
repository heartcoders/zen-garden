import { LitElement, html, css } from "lit";
import { customElement, state, query } from "lit/decorators.js";
import { Game, type GameStats, type HudState, type RoundResult } from "../game/game";
import { listPhotos, deletePhoto, sharePhoto, clearPhotos, type Photo } from "../game/photos";
import type { AlbumItem } from "./zen-home";
import "./zen-hud";
import "./zen-overlay";
import "./zen-home";
import "./zen-photo";

type Screen = "home" | "play" | "complete";

@customElement("zen-app")
export class ZenApp extends LitElement {
  @state() private hud: HudState | null = null;
  @state() private stats: GameStats | null = null;
  @state() private screen: Screen = "home";
  @state() private result: RoundResult | null = null;
  @state() private error: string | null = null;
  @state() private album: AlbumItem[] = [];
  @state() private lastPhotoId: number | null = null;
  @state() private viewing: AlbumItem | null = null;
  @state() private viewNote: string | null = null;
  @state() private flash = false;
  @query(".stage") private stage!: HTMLDivElement;

  private game: Game | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private photos: Photo[] = [];

  static styles = css`
    :host {
      --paper: #f3ecdf;
      --ink: #2b2824;
      --accent: #a8442c;
      --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Hiragino Mincho ProN", Georgia, serif;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
      display: block;
      position: relative;
      overflow: hidden;
      background: var(--ink);
    }
    .stage,
    .stage canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
    }
    .flash {
      position: absolute;
      inset: 0;
      background: #fff;
      pointer-events: none;
      animation: flash 0.7s ease-out forwards;
      z-index: 6;
    }
    @keyframes flash {
      from { opacity: 0.95; }
      to { opacity: 0; }
    }
    .error {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      padding: 32px;
      color: var(--paper);
      font: 16px var(--sans);
      text-align: center;
    }
  `;

  firstUpdated() {
    try {
      this.game = new Game();
    } catch (e) {
      console.error(e);
      this.error = "WebGL ist auf diesem Gerät nicht verfügbar.";
      return;
    }
    const game = this.game;
    this.stage.appendChild(game.canvas);
    game.addEventListener("hud", (e) => {
      this.hud = (e as CustomEvent<HudState>).detail;
      this.stats = game.stats;
    });
    game.addEventListener("complete", (e) => {
      this.result = (e as CustomEvent<RoundResult>).detail;
      this.lastPhotoId = null;
      this.flash = true;
      setTimeout(() => (this.flash = false), 800);
      // kurz das Foto „entwickeln“ lassen, dann die Karte zeigen
      setTimeout(() => (this.screen = "complete"), 450);
    });
    game.addEventListener("photo", (e) => {
      const p = (e as CustomEvent<Photo>).detail;
      this.lastPhotoId = p.id;
      void this.refreshAlbum();
    });

    this.resizeObserver = new ResizeObserver(() => {
      const r = this.stage.getBoundingClientRect();
      game.resize(Math.max(1, r.width), Math.max(1, r.height));
    });
    this.resizeObserver.observe(this.stage);
    this.hud = game.hud;
    this.stats = game.stats;
    game.start();
    void this.refreshAlbum();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.resizeObserver?.disconnect();
    this.game?.dispose();
    this.album.forEach((a) => URL.revokeObjectURL(a.url));
  }

  private async refreshAlbum() {
    this.photos = await listPhotos();
    this.album.forEach((a) => URL.revokeObjectURL(a.url));
    this.album = this.photos.map((p) => ({ id: p.id, round: p.round, url: URL.createObjectURL(p.blob) }));
  }

  private get lastPhotoUrl(): string | null {
    return this.album.find((a) => a.id === this.lastPhotoId)?.url ?? null;
  }

  private goHome = () => {
    this.game?.pause();
    this.stats = this.game?.stats ?? null;
    this.screen = "home";
  };

  private onContinue = () => {
    this.game?.begin();
    this.result = null;
    this.screen = "play";
  };

  private onNext = () => {
    this.game?.nextRound();
    this.result = null;
    this.screen = "play";
  };

  private onReset = async () => {
    this.game?.resetProgress();
    await clearPhotos();
    await this.refreshAlbum();
    this.stats = this.game?.stats ?? null;
    this.hud = this.game?.hud ?? null;
  };

  private openPhoto = (id: number | null) => {
    const item = this.album.find((a) => a.id === id);
    if (!item) return;
    this.viewNote = null;
    this.viewing = item;
  };

  private onShare = async (e: CustomEvent<number>) => {
    const p = this.photos.find((x) => x.id === e.detail);
    if (!p) return;
    const r = await sharePhoto(p);
    this.viewNote =
      r === "saved"
        ? "Foto gespeichert."
        : r === "shared"
          ? null
          : r === "declined"
            ? null
            : "Speichern ist hier nicht möglich – halte das Bild gedrückt, um es zu sichern.";
  };

  private onDelete = async (e: CustomEvent<number>) => {
    await deletePhoto(e.detail);
    if (this.lastPhotoId === e.detail) this.lastPhotoId = null;
    this.viewing = null;
    await this.refreshAlbum();
  };

  render() {
    if (this.error) return html`<div class="error">${this.error}</div>`;
    return html`
      <div class="stage"></div>
      ${this.screen === "play"
        ? html`<zen-hud
            .state=${this.hud}
            @zen-home=${this.goHome}
            @zen-hint=${() => this.game?.showHint()}
            @zen-mute=${() => this.game?.toggleMute()}
            @zen-music-volume=${(e: CustomEvent<number>) => this.game?.setMusicVolume(e.detail)}
            @zen-rotate=${(e: CustomEvent<number>) => this.game?.rotateBy((e.detail * Math.PI) / 6)}
          ></zen-hud>`
        : null}
      <zen-overlay
        ?hidden=${this.screen !== "complete"}
        .mode=${this.screen === "complete" ? "complete" : null}
        .result=${this.result}
        .photoUrl=${this.lastPhotoUrl}
        @zen-next=${this.onNext}
        @zen-home=${this.goHome}
        @zen-open-last-photo=${() => this.openPhoto(this.lastPhotoId)}
      ></zen-overlay>
      <zen-home
        ?hidden=${this.screen !== "home"}
        .stats=${this.stats}
        .album=${this.album}
        ?muted=${this.hud?.muted ?? false}
        .musicVolume=${this.hud?.musicVolume ?? 0.5}
        @zen-music-volume=${(e: CustomEvent<number>) => this.game?.setMusicVolume(e.detail)}
        @zen-continue=${this.onContinue}
        @zen-reset=${this.onReset}
        @zen-mute=${() => this.game?.toggleMute()}
        @zen-open-photo=${(e: CustomEvent<number>) => this.openPhoto(e.detail)}
      ></zen-home>
      <zen-photo
        ?hidden=${!this.viewing}
        .photo=${this.viewing}
        .note=${this.viewNote}
        @zen-close-photo=${() => (this.viewing = null)}
        @zen-share-photo=${this.onShare}
        @zen-delete-photo=${this.onDelete}
      ></zen-photo>
      ${this.flash ? html`<div class="flash"></div>` : null}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "zen-app": ZenApp;
  }
}
