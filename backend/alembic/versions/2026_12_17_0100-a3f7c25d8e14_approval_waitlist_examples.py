"""approval links, client feedback, waitlist and example posts

Revision ID: a3f7c25d8e14
Revises: c8d41e6f2b97
Create Date: 2026-12-17 01:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a3f7c25d8e14'
down_revision: Union[str, Sequence[str], None] = 'c8d41e6f2b97'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLES = ['approval_links', 'post_feedback', 'waitlist_signups']


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('brands') as batch_op:
        batch_op.add_column(sa.Column('example_posts', sa.Text(), nullable=False, server_default=''))
    op.create_table(
        'approval_links',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('brand_id', sa.Integer(), nullable=False),
        sa.Column('token_hash', sa.String(length=64), nullable=False),
        sa.Column('post_ids', sa.JSON(), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['brand_id'], ['brands.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('token_hash'),
    )
    op.create_index(op.f('ix_approval_links_brand_id'), 'approval_links', ['brand_id'], unique=False)
    op.create_table(
        'post_feedback',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('post_id', sa.Integer(), nullable=False),
        sa.Column('approval_link_id', sa.Integer(), nullable=True),
        sa.Column('decision', sa.String(length=20), nullable=False),
        sa.Column('comment', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['post_id'], ['posts.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['approval_link_id'], ['approval_links.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_post_feedback_post_id'), 'post_feedback', ['post_id'], unique=False)
    op.create_index(op.f('ix_post_feedback_approval_link_id'), 'post_feedback', ['approval_link_id'], unique=False)
    op.create_table(
        'waitlist_signups',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('email', sa.String(length=320), nullable=False),
        sa.Column('role', sa.String(length=30), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('email'),
    )
    op.create_index(op.f('ix_waitlist_signups_created_at'), 'waitlist_signups', ['created_at'], unique=False)
    # Net als de andere tabellen: niet bereikbaar via de Supabase REST API
    if op.get_bind().dialect.name == 'postgresql':
        for table in TABLES:
            op.execute(f'ALTER TABLE {table} ENABLE ROW LEVEL SECURITY')


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table('waitlist_signups')
    op.drop_table('post_feedback')
    op.drop_table('approval_links')
    with op.batch_alter_table('brands') as batch_op:
        batch_op.drop_column('example_posts')
