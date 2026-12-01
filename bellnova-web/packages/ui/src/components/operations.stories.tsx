import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import {
  DataTable,
  DescriptionList,
  FilterChips,
  LiveStatusBar,
  StatGrid,
  StatTile,
  StatusBadge,
  Timeline,
} from './operations';

const meta: Meta = { title: 'Bellnova UI/Operations' };
export default meta;
type Story = StoryObj;

export const KeyNumbers: Story = {
  render: () => (
    <StatGrid>
      <StatTile label="Active bookings" value={12} />
      <StatTile label="Awaiting assignment" value={3} hint="Oldest: 4 min" tone="warning" />
      <StatTile label="Unfulfilled" value={1} hint="No eligible ambulance" tone="danger" />
      <StatTile label="Median assignment time" value="2 min 10 s" hint="Last 24 hours" />
    </StatGrid>
  ),
};

export const Filters: Story = {
  render: () => {
    const [value, setValue] = useState('all');
    return (
      <FilterChips
        label="Queue segment"
        value={value}
        onChange={setValue}
        options={[
          { value: 'all', label: 'All', count: 12 },
          { value: 'emergency', label: 'Emergency', count: 7 },
          { value: 'hospital', label: 'Hospital', count: 5 },
          { value: 'delayed', label: 'Delayed', count: 0 },
        ]}
      />
    );
  },
};

export const Badges: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <StatusBadge>Requested</StatusBadge>
      <StatusBadge tone="info">En route</StatusBadge>
      <StatusBadge tone="success">Completed</StatusBadge>
      <StatusBadge tone="warning">Searching</StatusBadge>
      <StatusBadge tone="danger">Not fulfilled</StatusBadge>
    </div>
  ),
};

const rows = (
  <>
    <thead>
      <tr>
        <th scope="col">Reference</th>
        <th scope="col">Status</th>
        <th scope="col">Age</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>BN8K3F2Q</td>
        <td>
          <StatusBadge tone="warning">Searching</StatusBadge>
        </td>
        <td>4 min</td>
      </tr>
      <tr>
        <td>BN2H9XQ4</td>
        <td>
          <StatusBadge tone="info">En route</StatusBadge>
        </td>
        <td>11 min</td>
      </tr>
    </tbody>
  </>
);

export const Table: Story = { render: () => <DataTable caption="Booking queue">{rows}</DataTable> };

export const TableStale: Story = {
  render: () => (
    <DataTable caption="Booking queue (out of date)" stale>
      {rows}
    </DataTable>
  ),
};

export const LiveStates: Story = {
  render: () => (
    <>
      <LiveStatusBar state="live" updatedText="Updated just now" />
      <LiveStatusBar state="connecting" updatedText="Connecting…" />
      <LiveStatusBar state="polling" updatedText="Updated 3 s ago" pollSeconds={5} />
      <LiveStatusBar state="stale" updatedText="Last updated 2 min ago" />
    </>
  ),
};

export const BookingTimeline: Story = {
  render: () => (
    <Timeline
      label="Booking timeline"
      items={[
        { id: '1', title: 'Created', time: '10:02:11', dateTime: '2026-12-01T10:02:11Z' },
        { id: '2', title: 'Searching', time: '10:02:12', dateTime: '2026-12-01T10:02:12Z' },
        {
          id: '3',
          title: 'Offered',
          time: '10:02:14',
          dateTime: '2026-12-01T10:02:14Z',
          detail: 'Reason: nearest eligible ambulance',
        },
      ]}
    />
  ),
};

export const Details: Story = {
  render: () => (
    <DescriptionList
      items={[
        { term: 'Service', description: 'BLS' },
        { term: 'Pickup', description: '12 Example Road' },
        { term: 'Destination', description: 'Example Hospital' },
      ]}
    />
  ),
};
