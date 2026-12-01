import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Notice } from './Notice';
import { SchematicMap, type SchematicMarker } from './SchematicMap';
import { TextArea } from './TextArea';

const meta: Meta = { title: 'Bellnova UI/Dispatch console' };
export default meta;
type Story = StoryObj;

export const SuccessNotice: Story = {
  render: () => <Notice kind="success">Offer sent to ambulance TS09AB1234.</Notice>,
};

export const ReasonField: Story = {
  render: () => (
    <div style={{ maxWidth: 420 }}>
      <TextArea label="Reason" hint="Recorded in the audit log with your name." />
      <TextArea label="Reason (missing)" error="A reason is required." />
    </div>
  ),
};

export const ConfirmDialog: Story = {
  render: () => {
    const [open, setOpen] = useState(true);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open dialog</Button>
        <Dialog open={open} title="Override the ranking" onClose={() => setOpen(false)}>
          <p>Offer booking BN8K3F2Q to ambulance TS09AB1234 instead of the best-ranked one.</p>
          <TextArea label="Reason (required)" hint="Recorded in the audit log with your name." />
          <div className="dialog-actions">
            <Button>Send offer</Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      </>
    );
  },
};

const markers: SchematicMarker[] = [
  { id: 'p', label: 'Pickup BN8K3F2Q', lat: 17.385, lng: 78.4867, kind: 'pickup' },
  { id: '1', label: 'TS09AB1001', lat: 17.387, lng: 78.49, kind: 'eligible', badge: '1' },
  { id: '2', label: 'TS09AB1002', lat: 17.403, lng: 78.47, kind: 'eligible', badge: '2' },
  { id: '3', label: 'TS09AB1003', lat: 17.381, lng: 78.5, kind: 'excluded' },
  { id: '4', label: 'TS09AB1004', lat: 17.39, lng: 78.46, kind: 'excluded', stale: true },
];

export const StandInMap: Story = {
  render: () => <SchematicMap label="Pickup and ambulances around it" markers={markers} />,
};

export const StandInMapEmpty: Story = {
  render: () => <SchematicMap label="Pickup and ambulances around it" markers={[]} />,
};
