import {
  PinOrderKey,
  SidebarPin,
  withViewUpdate,
  type CreatePersonalViewInput,
  type DocId,
  type PersonalViewId,
  type PinnedDoc,
  type UpdateViewInput,
  type PinTarget,
  type PinKind,
  type ReorderPinInput
} from "@pp/shared"
import * as Match from "effect/Match"
import * as Atom from "effect/reactivity/Atom"
import { generateKeyBetween } from "fractional-indexing"

import { Keys } from "@/api/keys"
import { query } from "@/api/query"
import { viewMutation } from "@/api/viewMutation"
import {
  pinsIn,
  withOrderKey,
  withoutDocPin,
  withoutPin,
  withPin,
  withPredictedDocPin,
  withPredictedPin,
  type PinPrediction
} from "@/features/pins/lib/pins"
import { FAILURE_TTL } from "@/features/views/atoms/views"

export type PinsRequest = ReturnType<typeof pinsRequest>

export const pinsRequest = (orgSlug: string) =>
  ({
    _view: "pins",
    params: { orgSlug }
  }) as const

const pinsQuery = (req: PinsRequest) =>
  query("sidebarPins", "list", {
    params: req.params,
    reactivityKeys: [Keys.pins(req.params.orgSlug)]
  })

export const pinsFor = Atom.family((req: PinsRequest) =>
  Atom.optimistic(pinsQuery(req))
)

export type PinInput = Readonly<{
  payload: PinTarget
  prediction: PinPrediction
}>

export const pinItem = Atom.family(
  ({ req, slug }: Readonly<{ req: PinsRequest; slug: string }>) =>
    viewMutation(pinsFor(req), {
      name: "pinItem",
      predict: (pins: ReadonlyArray<SidebarPin>, input: PinInput) =>
        withPredictedPin(pins, slug, input.payload, input.prediction),
      call: (client, { payload }) => {
        const params = { ...req.params, slug }
        return Match.value(payload).pipe(
          Match.tagsExhaustive({
            ticket: (target) =>
              client.sidebarPins.pin({ params, payload: target }),
            sprint: (target) =>
              client.sidebarPins.pin({ params, payload: target }),
            view: (target) =>
              client.sidebarPins.pin({ params, payload: target }),
            doc: (target) => client.sidebarPins.pin({ params, payload: target })
          })
        )
      },
      confirm: withPin,
      publish: () => [Keys.pins(req.params.orgSlug)]
    })
)

export type PinItemKey = Readonly<{
  req: PinsRequest
  slug: string
  kind: PinKind
  ref: string
}>

export const unpinItem = Atom.family(({ req, slug, kind, ref }: PinItemKey) =>
  viewMutation(pinsFor(req), {
    name: "unpinItem",
    predict: (pins: ReadonlyArray<SidebarPin>, _input: void) =>
      withoutPin(pins, { projectSlug: slug, _tag: kind, ref }),
    call: (client) =>
      client.sidebarPins.unpin({
        params: { ...req.params, slug, kind, ref }
      }),
    confirm: (pins) => withoutPin(pins, { projectSlug: slug, _tag: kind, ref }),
    publish: () => [Keys.pins(req.params.orgSlug)]
  }).pipe(Atom.setIdleTTL(FAILURE_TTL))
)

export const reorderPin = Atom.family(({ req, slug, kind, ref }: PinItemKey) =>
  viewMutation(pinsFor(req), {
    name: "reorderPin",
    predict: (pins: ReadonlyArray<SidebarPin>, input: ReorderPinInput) =>
      withOrderKey(
        pins,
        { projectSlug: slug, _tag: kind, ref },
        input.orderKey
      ),
    call: (client, payload) =>
      client.sidebarPins.reorder({
        params: { ...req.params, slug, kind, ref },
        payload
      }),
    confirm: withPin,
    publish: () => [Keys.pins(req.params.orgSlug)]
  })
)

export type DocPinKey = Readonly<{ req: PinsRequest; id: DocId }>

export const pinDocToSidebar = Atom.family(({ req, id }: DocPinKey) =>
  viewMutation(pinsFor(req), {
    name: "pinDocToSidebar",
    predict: (pins: ReadonlyArray<SidebarPin>, doc: PinnedDoc) =>
      withPredictedDocPin(pins, id, doc),
    call: (client) =>
      client.sidebarPins.pinDoc({ params: { ...req.params, id } }),
    confirm: (pins, pin) => withPin(withoutDocPin(pins, id), pin),
    publish: () => [Keys.pins(req.params.orgSlug)]
  }).pipe(Atom.setIdleTTL(FAILURE_TTL))
)

export const unpinDocFromSidebar = Atom.family(({ req, id }: DocPinKey) =>
  viewMutation(pinsFor(req), {
    name: "unpinDocFromSidebar",
    predict: (pins: ReadonlyArray<SidebarPin>, _input: void) =>
      withoutDocPin(pins, id),
    call: (client) =>
      client.sidebarPins.unpinDoc({ params: { ...req.params, id } }),
    confirm: (pins) => withoutDocPin(pins, id),
    publish: () => [Keys.pins(req.params.orgSlug)]
  }).pipe(Atom.setIdleTTL(FAILURE_TTL))
)

export type ProjectPinsKey = Readonly<{ req: PinsRequest; slug: string }>

export const createPersonalView = Atom.family(({ req, slug }: ProjectPinsKey) =>
  viewMutation(pinsFor(req), {
    name: "createPersonalView",
    // Like the server: a new personal view goes on top of the project's pins.
    predict: (
      pins: ReadonlyArray<SidebarPin>,
      { id, ...view }: CreatePersonalViewInput
    ) =>
      withPin(
        pins,
        SidebarPin.cases.personalView.make({
          projectSlug: slug,
          ref: id,
          orderKey: PinOrderKey.make(
            generateKeyBetween(null, pinsIn(pins, slug)[0]?.orderKey ?? null)
          ),
          view
        })
      ),
    call: (client, payload) =>
      client.sidebarPins.createView({
        params: { ...req.params, slug },
        payload
      }),
    confirm: withPin
  }).pipe(Atom.setIdleTTL(FAILURE_TTL))
)

export type PersonalViewKey = Readonly<{
  req: PinsRequest
  slug: string
  id: PersonalViewId
}>

export const updatePersonalView = Atom.family(
  ({ req, slug, id }: PersonalViewKey) =>
    viewMutation(pinsFor(req), {
      name: "updatePersonalView",
      predict: (pins: ReadonlyArray<SidebarPin>, input: UpdateViewInput) =>
        pins.map((pin) =>
          pin.projectSlug === slug &&
          SidebarPin.isAnyOf(["personalView"])(pin) &&
          pin.ref === id
            ? { ...pin, view: withViewUpdate(pin.view, input) }
            : pin
        ),
      call: (client, payload) =>
        client.sidebarPins.updateView({
          params: { ...req.params, slug, id },
          payload
        }),
      confirm: withPin
    }).pipe(Atom.setIdleTTL(FAILURE_TTL))
)
