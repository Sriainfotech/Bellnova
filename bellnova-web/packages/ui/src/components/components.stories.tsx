import type { Meta, StoryObj } from '@storybook/react-vite';
import { AppShell } from './AppShell';
import { AuthCard, AuthPage } from './AuthLayout';
import { Button } from './Button';
import { Card } from './Card';
import { Notice } from './Notice';
import { StandInBadge, StandInBanner } from './StandIn';
import { TextField } from './TextField';

const meta: Meta = { title: 'Bellnova UI' };
export default meta;
type Story = StoryObj;

export const Buttons: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 12 }}>
      <Button>Primary</Button>
      <Button variant="secondary">Secondary</Button>
      <Button disabled>Disabled</Button>
    </div>
  ),
};

export const TextFields: Story = {
  render: () => (
    <div style={{ maxWidth: 360 }}>
      <TextField label="Mobile number" hint="We will send a one-time code to this number." />
      <TextField
        label="Mobile number (with an error)"
        error="Enter the number with its country code, for example +91 98765 43210."
        defaultValue="12345"
      />
    </div>
  ),
};

export const Notices: Story = {
  render: () => (
    <>
      <Notice kind="info">Your session ended. Please sign in again.</Notice>
      <Notice kind="warning">
        <strong>Not permitted.</strong> Your role does not allow this.
      </Notice>
      <Notice kind="error">
        <strong>Something went wrong on our side.</strong> Please try again.
      </Notice>
    </>
  ),
};

export const StandIns: Story = {
  render: () => (
    <>
      <StandInBanner>
        This environment uses stand-ins for SMS sign-in codes and the map. They do not reach real
        people or real services.
      </StandInBanner>
      <p>
        A badge on its own: <StandInBadge>Simulated map</StandInBadge>
      </p>
    </>
  ),
};

export const Cards: Story = {
  render: () => (
    <Card>
      <h2>Card</h2>
      <p>A bordered surface for grouping content.</p>
    </Card>
  ),
};

export const SignInPage: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <AuthPage>
      <AuthCard brand="BELLNOVA · Command Centre" title="Sign in">
        <TextField label="Mobile number" hint="We will send a one-time code to this number." />
        <Button>Send code</Button>
      </AuthCard>
    </AuthPage>
  ),
};

export const StaffShell: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <AppShell
      brand="BELLNOVA"
      title="Command Centre"
      nav={[
        { href: '#live', label: 'Live operations', current: true },
        { href: '#dispatch', label: 'Dispatch' },
        { href: '#escalations', label: 'Escalations' },
      ]}
      userLabel="Demo Dispatcher"
      onSignOut={() => undefined}
      banner={<StandInBanner>This environment uses stand-ins.</StandInBanner>}
    >
      <h1>Live operations</h1>
      <Card>
        <p>Page content goes here.</p>
      </Card>
    </AppShell>
  ),
};
