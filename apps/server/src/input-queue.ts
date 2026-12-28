import { neutralInput, TICK_RATE, type Input, type PlayerState } from "@cs2go/protocol";

export type InputQueue = {
  queue: Input[];
  last: Input;
  floor: number;
  surplus: number;
};
// clients send four inputs per message
export const SPARE_INPUTS = 4;
const idle = neutralInput();
const ACTIONS = [
  "jump",
  "reload",
  "buy",
  "buyDrop",
  "select",
  "equipment",
  "dropBomb",
  "drop",
  "pickup",
  "stab",
  "toggleSuppressor",
  "refund",
  "refundEquipment",
  "grenadeBuy",
  "grenadeRefund",
  "throwKind",
  "dropGrenade",
  "fire",
  "alternate",
  "utility",
] as const;

function skippable(input: Input, last: Input, player: PlayerState) {
  return (
    ACTIONS.every((key) => input[key] === idle[key]) &&
    !last.fire &&
    !last.alternate &&
    !last.utility &&
    input.use === last.use &&
    input.interact === last.interact &&
    (player.health <= 0 ||
      (player.grounded &&
        player.cooldown <= 0 &&
        player.reloadTime <= 0 &&
        !player.suppressorAction))
  );
}

export function takeInput(connection: InputQueue, player: PlayerState, tick: number) {
  const { queue } = connection;
  let input = queue.shift();
  if (
    input &&
    connection.surplus > 0 &&
    queue.length > SPARE_INPUTS &&
    skippable(input, connection.last, player)
  ) {
    input = queue.shift();
    connection.surplus--;
    connection.floor--;
  }
  connection.floor = Math.min(connection.floor, queue.length);
  if (tick % TICK_RATE === 0) {
    connection.surplus = Math.max(0, connection.floor - SPARE_INPUTS);
    connection.floor = queue.length;
  }
  if (input) {
    connection.last = input;
    player.ack = input.seq;
  }
  return input;
}
