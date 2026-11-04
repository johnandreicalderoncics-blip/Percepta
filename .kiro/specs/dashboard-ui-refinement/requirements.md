# Requirements Document

## Introduction

This document specifies the requirements for refining the Percepta dashboard user interface to reduce excessive whitespace, optimize color placement, and improve information density while maintaining the existing navy-amber-paper night-chart design system. The refinement applies to both the user dashboard and admin overview pages.

## Glossary

- **Dashboard**: The main user-facing page showing video analysis statistics, latest analysis, and recent history
- **Admin_Overview**: The administrative page showing system status, trend management, and user management
- **UI_System**: The application's visual design system including colors, spacing, typography, and component recipes
- **Hardcard**: A card component with paper background, 2px borders, and 6px hard offset shadows
- **Stat_Box**: A statistics display component with colored top border and numerical value
- **Constellation_Background**: The navy gradient background with subtle dot patterns
- **Color_Palette**: The design system colors including navy (#0e1450, #12185a), amber (#f4a72b), paper (white/cream), and line borders
- **Information_Density**: The amount of useful information displayed per unit of screen space
- **Visual_Hierarchy**: The arrangement of design elements to show their relative importance

## Requirements

### Requirement 1: Reduce Whitespace in Dashboard Layouts

**User Story:** As a user, I want the dashboard to display more information without excessive gaps, so that I can view my content efficiently

#### Acceptance Criteria

1. THE UI_System SHALL reduce vertical gaps between stat boxes from 2rem to 1rem
2. THE UI_System SHALL reduce vertical gaps between content sections from 1.5rem to 0.75rem
3. THE UI_System SHALL reduce padding inside hardcard components from 1.5rem to 1rem
4. THE UI_System SHALL reduce margin-bottom on page headers from 2rem to 1.25rem
5. WHEN the viewport width is below 640px, THE UI_System SHALL reduce gaps to 0.5rem for mobile optimization

### Requirement 2: Optimize Stat Box Layout Density

**User Story:** As a user, I want stat boxes to be more compact, so that I can see all key metrics at a glance

#### Acceptance Criteria

1. THE UI_System SHALL reduce stat box padding from 1.1rem/1.25rem to 0.85rem/1rem
2. THE UI_System SHALL reduce stat-value font size from 2rem to 1.75rem
3. THE UI_System SHALL reduce margin between stat-label and stat-value from 0.35rem to 0.25rem
4. THE UI_System SHALL reduce margin between stat-value and stat-change from 0.25rem to 0.15rem
5. THE UI_System SHALL maintain minimum grid column width at 210px for stat boxes

### Requirement 3: Compact Content Grid Spacing

**User Story:** As a user, I want analysis cards and recent history to use space efficiently, so that I can view more content without scrolling

#### Acceptance Criteria

1. THE Dashboard SHALL reduce content-grid gap from 1.5rem to 1rem
2. THE UI_System SHALL reduce analysis-header margin-bottom from 1.5rem to 1rem
3. THE UI_System SHALL reduce recent-list margin-bottom from 1.25rem to 0.85rem
4. THE UI_System SHALL reduce padding in recent-item from 0.85rem to 0.65rem
5. THE UI_System SHALL maintain border-bottom on recent-item at 1px for visual separation

### Requirement 4: Optimize Admin Overview Spacing

**User Story:** As an administrator, I want the admin overview to display system status and user management efficiently, so that I can manage the system effectively

#### Acceptance Criteria

1. THE Admin_Overview SHALL reduce admin-content gap from 1.5rem to 1rem
2. THE Admin_Overview SHALL reduce admin-section padding from 1.5rem to 1.1rem on desktop
3. THE Admin_Overview SHALL reduce trend-status-grid gap from 0.75rem to 0.5rem
4. THE Admin_Overview SHALL reduce table cell padding from 0.75rem/1rem to 0.6rem/0.85rem
5. THE Admin_Overview SHALL reduce margin on section-title from 0/0/1rem to 0/0/0.75rem

### Requirement 5: Enhance Color Placement for Visual Hierarchy

**User Story:** As a user, I want the color scheme to guide my attention to important information, so that I can quickly understand the dashboard content

#### Acceptance Criteria

1. THE UI_System SHALL preserve the navy constellation background on all dashboard pages
2. THE UI_System SHALL maintain colored top borders on stat boxes with the current color sequence
3. THE UI_System SHALL preserve amber accent for primary call-to-action buttons
4. THE UI_System SHALL maintain paper background for all hardcard components
5. THE UI_System SHALL keep line border color at current value for component separation

### Requirement 6: Maintain Hardcard Visual Recipe

**User Story:** As a user, I want cards to maintain their distinctive appearance, so that the design remains consistent and recognizable

#### Acceptance Criteria

1. THE UI_System SHALL preserve 2px solid borders on all hardcard components
2. THE UI_System SHALL maintain 6px hard offset shadow on desktop hardcard components
3. THE UI_System SHALL reduce hardcard shadow to 4px offset on mobile viewports
4. THE UI_System SHALL keep border-radius at current value for all cards
5. THE UI_System SHALL maintain paper background color for all hardcard components

### Requirement 7: Optimize Typography Spacing

**User Story:** As a user, I want text elements to be readable but compact, so that I can consume information efficiently

#### Acceptance Criteria

1. THE UI_System SHALL reduce page-title margin-bottom from 0.35rem to 0.25rem
2. THE UI_System SHALL reduce section-title margin-bottom from 1.25rem to 0.85rem
3. THE UI_System SHALL reduce analysis-title margin-bottom from 0.2rem to 0.15rem
4. THE UI_System SHALL maintain line-height values for body text at 1.55 for readability
5. THE UI_System SHALL preserve font-family assignments across all dashboard components

### Requirement 8: Compact Modal and Form Spacing

**User Story:** As an administrator, I want modal dialogs to be compact, so that I can complete actions without excessive scrolling

#### Acceptance Criteria

1. THE UI_System SHALL reduce modal-header padding from 1.25rem/1.5rem to 1rem/1.25rem
2. THE UI_System SHALL reduce modal-body padding from 1.5rem to 1.1rem
3. THE UI_System SHALL reduce form-group margin-bottom from 1rem to 0.75rem
4. THE UI_System SHALL reduce modal-form-actions gap from 0.9rem to 0.65rem
5. THE UI_System SHALL maintain modal-content border at 2px for visual consistency

### Requirement 9: Responsive Breakpoint Optimization

**User Story:** As a mobile user, I want the dashboard to adapt efficiently to small screens, so that I can use the application on any device

#### Acceptance Criteria

1. WHEN viewport width is below 640px, THE UI_System SHALL reduce all section padding to 1rem or less
2. WHEN viewport width is below 640px, THE UI_System SHALL reduce stat-value font size to 1.5rem
3. WHEN viewport width is below 640px, THE UI_System SHALL reduce content gaps to 0.5rem minimum
4. WHEN viewport width is below 968px, THE UI_System SHALL stack platform-scores into single column
5. WHEN viewport width is below 1200px, THE Dashboard SHALL stack content-grid into single column

### Requirement 10: Preserve Accessibility and Interaction States

**User Story:** As a user with accessibility needs, I want interactive elements to remain clearly identifiable, so that I can navigate the dashboard effectively

#### Acceptance Criteria

1. THE UI_System SHALL maintain focus ring styles on all interactive elements
2. THE UI_System SHALL preserve hover state transitions on buttons and links
3. THE UI_System SHALL keep minimum touch target size at 44x44px for mobile interactions
4. THE UI_System SHALL maintain color contrast ratios for WCAG AA compliance
5. THE UI_System SHALL preserve aria-labels and semantic HTML structure in all modified components

