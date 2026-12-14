/**
 * Set up the next workout: rep goal and count direction, time limit and
 * clock direction, and planned rests. Done before starting, since the phone
 * is usually out of reach once the workout is under way.
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { formatClock, type RestPlan, type WorkoutPlan } from '../workout';
import { Choice, NumberField, panelStyles, Stepper, ToolbarButton } from './controls';

const GOAL_PRESETS = [50, 100, 250, 500, 1000];
const MAX_GOAL = 9999;
const TIME_PRESETS = [10, 20, 30, 60, 90];
const MAX_MINUTES = 600;
const REST_EVERY = [5, 10, 15, 20, 25, 30, 40, 50, 100];
const REST_SECONDS = [10, 15, 20, 30, 45, 60, 90, 120, 180, 300];
const WORK_SECONDS = [15, 20, 30, 45, 60, 90, 120, 180, 300, 600];

const seconds = (s: number) => (s < 60 ? `${s} s` : formatClock(s * 1000) + ' min');

/** Short description of a plan, shown on the start screen. */
export function describePlan(plan: WorkoutPlan): string {
  const parts: string[] = [];
  parts.push(plan.goalReps === null ? 'No rep goal' : `${plan.goalReps} reps${plan.countDown ? ', counting down' : ''}`);
  if (plan.timeLimitMin !== null) parts.push(`${plan.timeLimitMin} min limit`);
  if (plan.rest.kind === 'reps') parts.push(`rest ${seconds(plan.rest.restS)} every ${plan.rest.every} reps`);
  if (plan.rest.kind === 'interval') parts.push(`work ${seconds(plan.rest.workS)} / rest ${seconds(plan.rest.restS)}`);
  return parts.join(' · ');
}

export function WorkoutPlanPanel({
  plan,
  onChange,
  onClose,
}: {
  plan: WorkoutPlan;
  onChange: (plan: WorkoutPlan) => void;
  onClose: () => void;
}) {
  const set = (change: Partial<WorkoutPlan>) => onChange({ ...plan, ...change });
  const setRest = (rest: RestPlan) => set({ rest });
  const rest = plan.rest;

  return (
    <View style={[StyleSheet.absoluteFill, panelStyles.backdrop]}>
      <View style={panelStyles.panel}>
        <ScrollView contentContainerStyle={panelStyles.content} keyboardShouldPersistTaps="handled">
          <Text style={panelStyles.title}>Reps</Text>
          <NumberField
            label="Goal (type a number, or tap one)"
            value={plan.goalReps}
            unit="reps"
            presets={GOAL_PRESETS}
            max={MAX_GOAL}
            onChange={(goalReps) => set({ goalReps, countDown: goalReps === null ? false : plan.countDown })}
          />
          <Choice
            label="Count"
            value={plan.countDown ? 'down' : 'up'}
            options={[
              { value: 'up', label: 'Up (reps done)' },
              { value: 'down', label: 'Down (reps left)' },
            ]}
            onChange={(v) => set({ countDown: v === 'down' })}
            disabled={plan.goalReps === null}
          />

          <Text style={panelStyles.title}>Time</Text>
          <NumberField
            label="Time limit (type minutes, or tap one)"
            value={plan.timeLimitMin}
            unit="minutes"
            presets={TIME_PRESETS}
            max={MAX_MINUTES}
            onChange={(timeLimitMin) =>
              set({ timeLimitMin, clockDown: timeLimitMin === null ? false : plan.clockDown })
            }
          />
          <Choice
            label="Clock"
            value={plan.clockDown ? 'down' : 'up'}
            options={[
              { value: 'up', label: 'Up (time so far)' },
              { value: 'down', label: 'Down (time left)' },
            ]}
            onChange={(v) => set({ clockDown: v === 'down' })}
            disabled={plan.timeLimitMin === null}
          />

          <Text style={panelStyles.title}>Rests</Text>
          <Choice
            label="Planned rests"
            value={rest.kind}
            options={[
              { value: 'none', label: 'None' },
              { value: 'reps', label: 'After reps' },
              { value: 'interval', label: 'Work / rest timer' },
            ]}
            onChange={(kind) =>
              setRest(
                kind === 'none'
                  ? { kind }
                  : kind === 'reps'
                    ? { kind, every: 25, restS: 30 }
                    : { kind, workS: 60, restS: 60 },
              )
            }
          />
          {rest.kind === 'reps' ? (
            <>
              <Stepper
                label="Rest after every"
                value={rest.every}
                options={REST_EVERY}
                format={(n) => `${n} reps`}
                onChange={(every) => setRest({ ...rest, every })}
              />
              <Stepper
                label="Rest for"
                value={rest.restS}
                options={REST_SECONDS}
                format={seconds}
                onChange={(restS) => setRest({ ...rest, restS })}
              />
            </>
          ) : null}
          {rest.kind === 'interval' ? (
            <>
              <Stepper
                label="Work for"
                value={rest.workS}
                options={WORK_SECONDS}
                format={seconds}
                onChange={(workS) => setRest({ ...rest, workS })}
              />
              <Stepper
                label="Then rest for"
                value={rest.restS}
                options={REST_SECONDS}
                format={seconds}
                onChange={(restS) => setRest({ ...rest, restS })}
              />
            </>
          ) : null}
          <Text style={panelStyles.text}>
            During a rest, reps aren’t counted and a rest countdown shows. Hold both hands above your head to end a
            rest early, or, while working, to pause. Do it again to carry on.
          </Text>
        </ScrollView>
        <ToolbarButton label="Done" onPress={onClose} />
      </View>
    </View>
  );
}
